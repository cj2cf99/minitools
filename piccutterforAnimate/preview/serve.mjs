import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  port: {type:'string', default:'8837'}, project:{type:'string'}, assets:{type:'string'},
  'reference-dir':{type:'string'}, 'state-file':{type:'string'},
  'site-root':{type:'string', default:'G:/cloudflare/myapp'}, 'character-root':{type:'string'},
}});
const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(values.project || join(here,'..'));
const mini = dirname(project);
const site = resolve(values['site-root']);
const character = resolve(values['character-root'] || join(mini,'../WebCharacter'));
const assets = resolve(values.assets || join(project,'runs/workbench-preview/assets'));
const stateFile = resolve(values['state-file'] || join(project,'runs/workbench-preview/project.json'));
const wardrobe = join(dirname(stateFile),'wardrobe');
const reference = values['reference-dir'] && resolve(values['reference-dir']);
const port = Number(values.port);
const host = '127.0.0.1:' + port;
const origin = 'http://' + host;
const {shell} = await import(pathToFileURL(join(site,'src/pages/navigation.js')));
await access(join(assets,'parts.json'));
await mkdir(dirname(stateFile),{recursive:true});

const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp',
  '.mp4':'video/mp4','.json':'application/json; charset=utf-8','.woff2':'font/woff2','.ico':'image/x-icon'};
const icon = '<path d="m3 11 8.5-5 8.5 5-8.5 5zM4 15l7.5 4.4 7.5-4.4M4 19l7.5 4.4 7.5-4.4"/>';
const assetExists = async file => { try { await access(file); return true; } catch { return false; } };

function send(res, status, body, type='text/plain; charset=utf-8') {
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});
  res.end(body);
}

async function serveFile(req,res,file) {
  const info = await stat(file);
  if (!info.isFile()) return send(res,404,'文件不存在');
  const headers = {'Content-Type':types[extname(file).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges':'bytes','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'};
  const range = req.headers.range;
  let start=0,end=info.size-1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0,info.size-Number(match[2]));
      end = match[1] && match[2] ? Math.min(end,Number(match[2])) : end;
    } else start = info.size;
    if (start>end || start<0 || !Number.isSafeInteger(start)) {
      res.writeHead(416,{'Content-Range':'bytes */'+info.size});return res.end();
    }
    headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;
  }
  headers['Content-Length']=Math.max(0,end-start+1);
  res.writeHead(range ? 206 : 200, headers);
  if(req.method==='HEAD' || info.size===0) return res.end();
  const stream=createReadStream(file,{start,end});
  res.on('close',()=>stream.destroy());
  stream.on('error',()=>res.destroy()).pipe(res);
}

function under(root,name) {
  const file=resolve(root,name);
  return file.startsWith(resolve(root)+sep) ? file : null;
}

async function dispatch(req,res) {
  if (req.headers.host!==host) return send(res,400,'请使用预览地址');
  const path=decodeURIComponent(new URL(req.url,origin).pathname);
  if(path.includes('\\') || path.includes('\0')) return send(res,400,'地址无效');
  if(path==='/preview-api/wardrobe'){
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')return send(res,403,'来源无效');
    const chunks=[];let bytes=0;
    for await(const chunk of req){bytes+=chunk.length;if(bytes>8*1024*1024)return send(res,413,'PNG 超过 8 MB');chunks.push(chunk);}
    const png=Buffer.concat(chunks);
    if(png.length<33||!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||png.toString('ascii',12,16)!=='IHDR'
       ||!png.readUInt32BE(16)||!png.readUInt32BE(20)||png.readUInt32BE(16)>4096||png.readUInt32BE(20)>4096)return send(res,400,'请选择有效的透明 PNG');
    const id=randomUUID();await mkdir(wardrobe,{recursive:true});await writeFile(join(wardrobe,id+'.png'),png,{flag:'wx'});
    return send(res,201,JSON.stringify({id}),types['.json']);
  }
  if(path==='/preview-api/state') {
    if(req.method==='GET') {
      let saved='null';
      try { saved=await readFile(stateFile,'utf8'); } catch(e) { if(e.code!=='ENOENT') throw e; }
      return send(res,200,saved,types['.json']);
    }
    if(req.method!=='POST' || req.headers.origin!==origin || req.headers['sec-fetch-site']==='cross-site') return send(res,403,'来源无效');
    let bytes=0;const chunks=[];
    for await(const chunk of req){bytes+=chunk.length;if(bytes>196608)return send(res,413,'项目太大');chunks.push(chunk);}
    let value;
    try { value=JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {return send(res,400,'JSON 无效');}
    if(value?.version!==1 || !Number.isInteger(value.stage) || value.stage<0 || value.stage>5) return send(res,400,'进度无效');
    const tmp=stateFile+'.'+randomUUID()+'.tmp';
    await writeFile(tmp,JSON.stringify(value));await rename(tmp,stateFile);return send(res,200,'{"ok":true}',types['.json']);
  }
  if(req.method!=='GET' && req.method!=='HEAD') return send(res,405,'方法不支持');
  if(path==='/'){res.writeHead(302,{Location:'/minitools/#/piccutterforAnimate'});return res.end();}
  if(path==='/minitools' || path==='/minitools/') {
    const html=shell(await readFile(join(mini,'public/index.html'),'utf8'),'/minitools/',{});
    return send(res,200,html,types['.html']);
  }
  if(path==='/minitools/tools/index.js') {
    const index=await readFile(join(mini,'public/tools/index.js'),'utf8');
    const entry={id:'piccutterforAnimate',group:'calc',name:'立绘动画工作台',desc:'分件、绑定与动作调优',icon};
    return send(res,200,index+'\nif(!TOOLS.some(t=>t.id==="piccutterforAnimate")) TOOLS.push('+JSON.stringify(entry)+');',types['.js']);
  }
  if(path==='/preview-api/catalog') {
    const sourcePhoto=!!reference && await assetExists(join(reference,'01.jpg'));
    const referenceVideo=!!reference && await assetExists(join(reference,'03.mp4'));
    return send(res,200,JSON.stringify({sourcePhoto,referenceVideo,motion:await assetExists(join(assets,'motion.json'))}),types['.json']);
  }
  if(path==='/minitools/tools/piccutterforAnimate.js')return serveFile(req,res,join(here,'workbench.js'));
  if(path==='/minitools/tools/piccutterforAnimate.css')return serveFile(req,res,join(here,'workbench.css'));
  const script=/^\/preview-static\/(rig|stage|panels|appearance|planes|structure-panel|rig-look)\.js$/.exec(path);
  if(script)return serveFile(req,res,join(here,script[1]+'.js'));
  const preset=/^\/preview-art\/(fist|open|sneaker|bob-front|bob-back)\.png$/.exec(path);
  if(preset)return serveFile(req,res,join(here,'art',preset[1]+'.png'));
  const custom=/^\/preview-swap\/([a-f0-9-]{36})\.png$/.exec(path);
  if(custom)return serveFile(req,res,join(wardrobe,custom[1]+'.png'));
  if(path==='/preview-media/source.png')return serveFile(req,res,join(project,'study/silver-twin/source.png'));
  if(path.startsWith('/preview-media/reference/') && reference) {
    const name=path.slice('/preview-media/reference/'.length);
    if(['01.jpg','02.jpg','03.mp4'].includes(name))return serveFile(req,res,join(reference,name));
  }
  const folders=[['/preview-data/',assets],['/preview-media/parts/',join(project,'study/silver-twin/result')],
    ['/preview-rig/images/',join(character,'assets/white')],['/preview-rig/src/',join(character,'vendor/rigby2d/src')],
    ['/assets/styles/',join(site,'src/client/styles')],['/assets/shell/',join(site,'src/client/shell')],
    ['/assets/icons/',join(site,'public/assets/icons')],['/minitools/',join(mini,'public')]];
  if(path==='/records/hu-shi/hu-shi.svg')return serveFile(req,res,join(site,'public/records/hu-shi/hu-shi.svg'));
  for(const [prefix,folder] of folders)if(path.startsWith(prefix)){
    const file=under(folder,path.slice(prefix.length));
    if(file && types[extname(file).toLowerCase()])return serveFile(req,res,file);
  }
  if(path==='/favicon.ico')return send(res,204,'');
  return send(res,404,'预览中没有此页面');
}

createServer((req,res)=>dispatch(req,res).catch(err=>{
  if(res.headersSent)return res.destroy();
  if(err.code!=='ENOENT')console.error(err.message);
  send(res,err.code==='ENOENT'?404:500,err.code==='ENOENT'?'素材不存在':'预览读取失败');
})).listen(port,'127.0.0.1',()=>console.log('Ready '+origin+'/minitools/#/piccutterforAnimate'));
