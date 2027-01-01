# frozen_string_literal: true
require 'json'
request = JSON.parse(STDIN.read)
$LOAD_PATH.unshift(File.expand_path(request.fetch('base', '.')))
require File.expand_path(request.fetch('file'))
selector = request.fetch('exported')
target, kind, method = selector.partition(/[.#]/)
owner = target.split('::').reduce(Object) { |o, name| o.const_get(name, false) }
results = request.fetch('batch').map do |args|
  if kind == '#'
    value = args.shift
    raise ArgumentError unless value.instance_of?(owner)
    value.public_send(method, *args)
  else
    owner.public_send(method, *args)
  end
end
STDOUT.write(JSON.generate(results))
