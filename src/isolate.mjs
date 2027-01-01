import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const images={js:'node:24-bookworm-slim',python:'python:3.12-slim',ruby:'ruby:3.3-slim'};
const platforms={js:['node','project-node.mjs'],python:['python3','project-python.py'],ruby:['ruby','project-ruby.rb']};
const docker=(args,opts={})=>spawnSync('docker',args,{encoding:'utf8',timeout:12000,maxBuffer:4*1024*1024,...opts});
export function available(){
  return docker(['info','--format','{{.OSType}}']).stdout?.trim()==='linux';
}
export function runtimeImage(language) {
  const name=images[language];
  if(!name)throw Error('Unknown runtime');
  const id=()=>docker(['image','inspect','--format','{{.Id}}',name]).stdout?.trim();
  let image=id();
  if(!image){
    if(docker(['pull',name],{timeout:180000}).status!==0)throw Error('Cannot pull '+name);
    image=id();
  }
  if(!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('Missing image ID');
  return image;
}
function mount(path,destination,writable=false) {
  const source=realpathSync(path);
  if(/[,"\r\n]/.test(source))throw Error('Choose a simpler output directory for Docker mounts');
  return ['--mount','type=bind,source='+source+',target='+destination+(writable?'':',readonly')];
}
function container(image,flags,command,input,installer=false) {
  if(!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('Invalid container image');
  const name='rsprout-'+randomUUID();
  const uid=process.getuid?.() || 65534, gid=process.getgid?.() || 65534;
  const result=docker(['run','--rm','--pull=never','-i','--name',name,
    '--user',installer?uid+':'+gid:'65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--pids-limit=48','--cpus=1','--memory=512m','--read-only',
    '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size='+(installer?'256m':'32m'),'-e','HOME=/tmp',
    ...(installer?[]:['--network=none']),...flags,'--entrypoint',command[0],image,...command.slice(1)],
    {input,timeout:installer?120000:12000,killSignal:'SIGKILL'});
  if(result.error)docker(['rm','-f',name]);
  if(result.status!==0)throw Error(installer?'Package installation failed': 'Isolated worker failed. Check Docker, imports or inputs.');
  return result.stdout;
}

// The resolver sees a fresh directory containing only validated dependency specs.
export function install(image,dir,command) {
  return container(image,[...mount(dir,'/packages',true),'-w','/packages'],command,'',true);
}

export function isolatedRun(tool,root,input) {
  const key=tool.language==='ts'?'js':tool.language;
  const [bin,worker]=platforms[key];
  const src=fileURLToPath(new URL(worker,import.meta.url));
  const opts=key==='python'?['-I','-B','-S']:key==='ruby'?['--disable-gems']:['--max-old-space-size=256'];
  return container(tool.image,[...mount(root,'/repo'),...mount(src,'/'+worker),'-w','/repo'],
    [bin,...opts,'/'+worker],input);
}
