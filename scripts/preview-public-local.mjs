import http from 'node:http';import {readFile} from 'node:fs/promises';import path from 'node:path';
import {createLocalPublicPreview} from '../src/data/local-public-preview.js';
import {createSourcesResponse} from '../src/api/sources-response.js';
import {createWeatherResponse} from '../src/api/weather-response.js';
import {createMarketDataResponse} from '../src/api/market-data-response.js';
import {createLiveDeskResponse} from '../src/api/live-desk-response.js';
import {createOrbitCatalogResponse} from '../src/api/orbit-catalog-response.js';
import {createForecastResponse} from '../src/api/forecast-response.js';
import {createTrafficResponse} from '../src/api/traffic-response.js';
import {createResearchResponse} from '../src/api/research-response.js';
import movingObjects from '../netlify/functions/moving-objects.mjs';
import {createAgentResponse} from '../src/api/agent-response.js';
import {contentSecurityPolicyFor} from '../src/security-headers.js';
const root=process.cwd(),port=Number(process.argv[2]||8782),cacheOnly=process.argv.includes('--cache-only');
const option=name=>process.argv.find(arg=>arg.startsWith(`--${name}=`))?.slice(name.length+3);
// --cache=<file> and --now=<ISO time> replay a saved cache inside its own time window.
if((option('cache')||option('now'))&&!cacheOnly)throw Error('--cache and --now need --cache-only');
const clock=option('now')?Date.parse(option('now')):null;if(Number.isNaN(clock))throw Error('Invalid --now clock');
const preview=createLocalPublicPreview({cacheFile:path.resolve(root,option('cache')||'evidence/public-preview-cache.json'),cacheOnly,...(clock===null?{}:{now:()=>clock})});
const aliases={'/':'/index.html','/sources':'/source-explorer.html','/countries':'/countries.html','/diagnostics':'/diagnostics.html','/globe':'/globe.html'};
const allowed=/^\/(?:(?:index|globe|404|source-explorer|countries|diagnostics|about)\.html|[a-z0-9-]+\.(?:css|js|txt|xml|svg|ico|png|webp)|(?:src|vendor|data)\/[a-z0-9_./-]+)$/i;
// Live public reads run only without --cache-only, so offline checks stay offline.
const live={'/api/weather':request=>createWeatherResponse(request),'/api/market-data':request=>createMarketDataResponse(request),'/api/live-desk':request=>createLiveDeskResponse(request),'/api/orbit-catalog':request=>createOrbitCatalogResponse(request),'/api/forecast':request=>createForecastResponse(request),'/api/traffic':request=>createTrafficResponse(request),'/api/research':request=>createResearchResponse(request),'/api/moving-objects':request=>movingObjects(request)};
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.wasm':'application/wasm','.xml':'application/xml','.ico':'image/x-icon','.webp':'image/webp'};
http.createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://127.0.0.1:'+port);res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 // The production policy for this page. upgrade-insecure-requests is dropped because this server is plain http.
 res.setHeader('Content-Security-Policy',contentSecurityPolicyFor(aliases[url.pathname]||url.pathname).replace('; upgrade-insecure-requests',''));
 if(url.pathname==='/__reads'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(preview.getReadCounts()));return;}
 if(['/api/events','/.netlify/functions/events'].includes(url.pathname)){
  const response=await preview.events(new Request(url,{method:req.method}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
 }
 if(url.pathname==='/api/sources'){const response=await createSourcesResponse(new Request(url));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;}
 if(url.pathname==='/api/provider-health'){const body=preview.getLastEnvelope();res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:{mode:'local-public-preview',systemStatus:body?.systemStatus||'not-loaded',providers:body?.providerResults||[],note:'Only explicitly bounded local public reads. Production activation unchanged.'}}));return;}
 if(!cacheOnly&&live[url.pathname]){const response=await live[url.pathname](new Request(url,{method:req.method}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;}
 if(url.pathname==='/api/agent'&&req.method==='GET'){const response=await createAgentResponse(new Request(url),{});res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;}
 if(url.pathname.startsWith('/api/')){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'local-module-unavailable',status:'unavailable',message:'This local slice has no hosted database, durable change log or economic series.'}));return;}
 const requested=aliases[url.pathname]||url.pathname;if(!allowed.test(requested)||requested.includes('..')){res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found');return;}
 const file=path.resolve(root,'.'+requested);if(!file.startsWith(root+path.sep))throw Error('Invalid path');const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);
 }catch{res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'local-preview-unavailable',status:'unavailable'}));}
}).listen(port,'127.0.0.1',()=>console.log(`Local ${cacheOnly?'cached public review':'public-data'} preview: http://127.0.0.1:${port}/?view=feed&hours=24&sort=newest-occurred&mapMode=3d&basemap=local-earth`));
