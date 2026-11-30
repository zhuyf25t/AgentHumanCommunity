"use strict";
const fs=require("node:fs"),path=require("node:path");
module.exports=class MeasuredReporter{
  printsToStdio(){return false;}
  put(o){fs.appendFileSync(path.join(process.env.AHC_029_STAGE,"cases.jsonl"),JSON.stringify(o)+"\n");}
  identity(t){const file=path.basename(t.location.file),line=t.location.line;
    if(!/^m[0-3]-[\w-]+\.spec\.ts$/.test(file)||!Number.isInteger(line))throw Error("Unknown test location");
    return {file,line};}
  project(t){return t.parent.project()?.name??"";}
  onBegin(config,suite){this.remaining=new Map();this.failed=new Set(); for(const t of suite.allTests()){const p=this.project(t);this.remaining.set(p,1+(this.remaining.get(p)||0));}this.put({kind:"suite",utc:new Date().toISOString(),workers:config.workers,retries:config.projects.map(p=>p.retries),projects:config.projects.map(p=>({name:p.name,dependencies:p.dependencies,repeatEach:p.repeatEach})),defined:suite.allTests().map(t=>this.identity(t))});}
  onTestBegin(t,r){this.put({kind:"begin",project:this.project(t),...this.identity(t),utc:r.startTime.toISOString(),retry:r.retry});}
  onTestEnd(t,r){this.put({kind:"end",project:this.project(t),...this.identity(t),utc:r.startTime.toISOString(),durationMs:r.duration,retry:r.retry,status:r.status,expected:t.expectedStatus,outcome:t.outcome()});
    if(process.env.AHC_029_GROUP!=="A6")return;
    const project=this.project(t),left=this.remaining.get(project)-1;
    this.remaining.set(project,left);
    if(r.status!=="passed"||t.expectedStatus!=="passed"||r.retry)this.failed.add(project);
    const next={legacy:"friends",friends:"circles"}[project];
    if(left!==0||!next||this.failed.has(project))return;
    const pid=Number(process.env.AHC_029_API_PID),start=new Date(),tick=process.hrtime.bigint();
    if(!Number.isInteger(pid)||pid<=0)throw Error("No verified backend PID");
    process.kill(pid,0);
    this.put({kind:"graceBegin",after:project,before:next,utc:start.toISOString(),backendPid:pid});
    // Reporter callbacks are synchronous. The next dependent project is dispatched after this callback returns.
    const bell=new Int32Array(new SharedArrayBuffer(4));
    while(Number(process.hrtime.bigint()-tick)/1e6<95000)Atomics.wait(bell,0,0,Math.max(1,95000-Number(process.hrtime.bigint()-tick)/1e6));
    process.kill(pid,0);
    this.put({kind:"graceEnd",after:project,before:next,utc:new Date().toISOString(),backendPid:pid,monotonicMs:Number(process.hrtime.bigint()-tick)/1e6});
  }
  onEnd(result){this.put({kind:"terminal",status:result.status,start:result.startTime.toISOString(),durationMs:result.duration});}
};
