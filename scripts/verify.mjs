// @ts-check
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFile, mkdtemp, mkdir, rm, access} from 'node:fs/promises'
import {createServer} from 'node:net'
import {join, resolve, basename, relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const root=fileURLToPath(new URL('../',import.meta.url))
const frontend=join(root,'frontend'), backend=join(root,'backend'), skill=join(root,'agent-skill')
const windows=process.platform==='win32'
/** @type {string|undefined} */
let verifiedSkill

/** @returns {NodeJS.ProcessEnv} */
function cleanEnvironment(){
  const keys=/^(?:PATH|SYSTEMROOT|COMSPEC|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|HOMEDRIVE|HOMEPATH|WINDIR|USERNAME|USER|SHELL|LANG|TERM|LC_ALL|JAVA_HOME|JDK_HOME|SBT_HOME|COURSIER_CACHE|XDG_CACHE_HOME|PLAYWRIGHT_BROWSERS_PATH|AHC_E2E_(?:CHROMIUM|BASE_URL|BACKEND_URL)|NPM_CONFIG_CACHE|NUMBER_OF_PROCESSORS)$/i
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>keys.test(k)))
  return {...env, ...(verifiedSkill ? {AHC_E2E_SKILL_ROOT:verifiedSkill} : {}),
    CI:'1', SBT_SUPERSHELL:'false', npm_config_audit:'false', npm_config_fund:'false'}
}

/** @param {string} cwd @param {string} executable @param {readonly string[]} args @returns {Promise<void>} */
export function runStep(cwd,executable,args){
  const started=performance.now()
  const label='['+(relative(root,cwd)||'.')+'] '+[executable,...args].join(' ')
  console.log('\n'+label)
  const batch=windows && (executable==='npm'||executable==='sbt')
  // Only fixed tool names and parameters created by the runner can enter cmd.
  if(batch && args.some(arg=>!/^[A-Za-z0-9_./: =-]+$/.test(arg)))throw Error('Unsafe build parameter')
  const tool=batch ? process.env.ComSpec??'cmd.exe' : executable
  const argv=batch ? ['/d','/s','/c',executable+' '+args.map(arg=>'"'+arg+'"').join(' ')] : [...args]
  return new Promise((ok,fail)=>{
    const child=spawn(tool,argv,{cwd,stdio:'inherit',env:cleanEnvironment(),
      windowsHide:true,windowsVerbatimArguments:batch,detached:!windows})
    let cancelled=false
    function stop(){
      if(cancelled || !child.pid)return
      cancelled=true
      if(windows) spawn('taskkill.exe',['/T','/F','/PID',String(child.pid)],{windowsHide:true})
      else try {process.kill(-child.pid,'SIGTERM')}catch {child.kill()}
    }
    process.once('SIGINT',stop)
    process.once('SIGTERM',stop)
    function detach(){
      process.off('SIGINT',stop)
      process.off('SIGTERM',stop)
    }
    child.once('error',e=>{detach();fail(e)})
    child.once('close',(code,signal)=>{
      detach()
      const elapsed=((performance.now()-started)/1000).toFixed(1)
      console.log(label+'  '+elapsed+'s  exit '+(code??signal))
      if(code===0&&!cancelled)ok()
      else fail(Error('验证失败 '+label+' ('+(code??signal)+')'))
    })
  })
}

/** @param {string} url @returns {Promise<void>} */
async function checkPort(url){
  const {hostname,port}=new URL(url)
  assert(['localhost','127.0.0.1'].includes(hostname)&&port,'验收仅允许显式的本机端口')
  await new Promise((resolve,reject)=>{
    const server=createServer()
    server.once('error',reject)
    server.listen(Number(port),hostname,()=>server.close(e=>e?reject(e):resolve(undefined)))
  })
}

/** @param {string} file */
async function digest(file){
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

/** @param {string} archive */
async function checkContracts(archive){
  for(const name of ['contract/openapi.json','contract/ws-frames.schema.json','agent-skill/tools.json']){
    assert.equal(await digest(join(archive,name)),await digest(join(root,name)),name+' differs from Scala export')
  }
  const spec=JSON.parse(await readFile(join(archive,'contract/openapi.json'),'utf8'))
  const operations=Object.entries(spec.paths).flatMap(([path,item])=>
    Object.entries(item).filter(([method])=>/^(get|post|put|patch|delete)$/.test(method))
      .map(([method,value])=>({path,method,value})))
  assert.equal(operations.length,69,'HTTP operation count')
  assert.equal(new Set(operations.map(o=>o.value.operationId)).size,69,'operationId must be unique')
  assert.equal(operations.filter(o=>o.value['x-web']===true).length,62,'browser API count')
  const tools=operations.filter(o=>o.value.tags?.includes('agent-tool'))
  assert.equal(tools.length,15,'Agent HTTP count')
  assert.ok(tools.some(o=>o.path.endsWith('/world/portal')&&o.method==='post'))
  assert.ok(spec.components.schemas.ArtIndex,'missing public art schema')
  assert.ok(spec.components.schemas.PortalBrief,'missing portal schema')
}

/** @param {{load:boolean}} options */
export async function verify({load}){
  assert.ok(Number(process.versions.node.split('.')[0])>=24,'Use Node.js 24+')
  await checkPort(process.env.AHC_E2E_BASE_URL??'http://localhost:5173')
  await checkPort(process.env.AHC_E2E_BACKEND_URL??'http://127.0.0.1:8080')
  for(const dir of [frontend,skill]){
    await access(join(dir,'package-lock.json'))
    await runStep(dir,'npm',['ci'])
  }
  const target=join(backend,'target')
  await mkdir(target,{recursive:true})
  const temp=await mkdtemp(join(target,'verify-'))
  const scratch='target/'+basename(temp)
  await mkdir(join(temp,'agent-skill'))
  await mkdir(join(temp,'contract'))
  try {
    await runStep(root,process.execPath,['scripts/assets/checkAssets.mjs','--campus','thu'])
    await runStep(root,process.execPath,['--test','--test-isolation=none','scripts/assets/assets.test.mjs'])
    await runStep(root,process.execPath,['--test','deploy/tests/release.test.mjs'])
    await runStep(root,process.execPath,['frontend/node_modules/typescript/bin/tsc','-p','scripts','--noEmit'])
    await runStep(root,process.execPath,['frontend/node_modules/typescript/bin/tsc','-p','scripts/assets','--noEmit'])
    await runStep(root,process.execPath,['scripts/assets/packAssets.mjs','--campus','thu','--root',join(temp,'assets')])
    await runStep(root,process.execPath,['scripts/assets/checkAssets.mjs','--root',join(temp,'assets')])
    await runStep(backend,'sbt',['verifyBaseline','test','runMain services.system.ContractExport '+scratch+'/contract'])
    await checkContracts(temp)
    for(const name of ['gen:check','typecheck','test','build'])await runStep(frontend,'npm',['run',name])
    await runStep(skill,'npm',['test'])
    verifiedSkill=join(temp,'bundle')
    await runStep(root,process.execPath,['agent-skill/build.mjs',verifiedSkill])
    await runStep(root,process.execPath,['agent-skill/node_modules/typescript/bin/tsc','-p','npc'])
    await runStep(root,process.execPath,['--test','npc/test/choices.test.mjs','npc/test/runner.test.mjs'])
    await runStep(frontend,'npm',['run','e2e'])
    if(load){
      await runStep(backend,'sbt',['loadTest'])
      await runStep(frontend,'npm',['run','e2e:load'])
    }
  }catch(e){
    console.error('已保留本轮隔离产物 '+temp)
    throw e
  }finally{
    verifiedSkill=undefined
  }
  // Only remove the temporary directory created by this invocation.
  await rm(temp,{recursive:true,force:true})
  console.log('全部验收步骤完成')
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.slice(2).some(arg=>arg!=='--load'))throw Error('Usage: node scripts/verify.mjs [--load]')
  await verify({load:process.argv.includes('--load')})
}
