import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { root } from './ae-control.mjs';

await fs.mkdir(path.join(root,"verification"),{recursive:true});
const child = spawn(process.execPath,[path.join(root,'mcp-server.mjs')],{stdio:['pipe','pipe','inherit'],windowsHide:true});
const pending = new Map();
let nextId = 1;
readline.createInterface({input:child.stdout}).on('line',line => {
    const message = JSON.parse(line);
    const callback = pending.get(message.id);
    if (callback) { pending.delete(message.id); callback(message); }
});
child.on('exit',(code) => {
    for (const callback of pending.values()) callback({error:{message:`MCP server exited (${code})`}});
    pending.clear();
});

async function rpc(method,params={}) {
    const id = nextId++;
    const response = new Promise((resolve,reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); },180000);
        pending.set(id,message => { clearTimeout(timer); message.error ? reject(new Error(message.error.message)) : resolve(message.result); });
    });
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    return response;
}
async function call(name,args={}) {
    const response = await rpc('tools/call',{name,arguments:args});
    if (response.isError) throw new Error(response.content[0].text);
    return JSON.parse(response.content[0].text).result;
}
try {
    const initialized = await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'ae-integration-check',version:'1.0.0'}});
    assert.equal(initialized.serverInfo.name,'ae-local-bridge');
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    const listed = await rpc('tools/list');
    assert.equal(listed.tools.length,4);
    console.log(JSON.stringify({stage:'mcp_protocol',ok:true,tools:listed.tools.map(t=>t.name)}));
    const before = await call('ae_get_status');
    assert.match(before.version,/^26\.2/);
    const template = await fs.readFile(path.join(root,'smoke-test.jsx'),'utf8');
    const code = template.replace('OUTPUT_DIR',()=>JSON.stringify(path.join(root,'verification')));
    const built = await call('ae_run_jsx',{code});
    console.log(JSON.stringify({stage:'create_animate_save',ok:true,...built}));
    const after = await call('ae_get_status');
    assert.equal(after.projectFile,built.projectFile,'Repeated commands must control the same AE project.');
    assert.equal(after.compositions.find(comp=>comp.name===built.composition)?.layers,4);
    console.log(JSON.stringify({stage:'persistent_project',ok:true,projectFile:after.projectFile}));
    const image = await call('ae_export_frame',{composition:built.composition,time:1.5});
    assert.ok(image.bytes > 1000);
    console.log(JSON.stringify({stage:'native_frame_render',ok:true,...image}));
    const refused = await rpc('tools/call',{name:'ae_save_project',arguments:{projectPath:built.projectFile}});
    assert.equal(refused.isError,true);
    assert.match(refused.content[0].text,/Destination exists/);
    const failed = await rpc('tools/call',{name:'ae_run_jsx',arguments:{code:'throw new Error("intentional recovery probe");'}});
    assert.equal(failed.isError,true);
    assert.match(failed.content[0].text,/intentional recovery probe/);
    const recovered = await call('ae_get_status');
    assert.equal(recovered.projectFile,built.projectFile);
    const report = {verifiedAt:new Date().toISOString(),version:after.version,tools:listed.tools.map(t=>t.name),
        checks:['MCP initialization','tool discovery','create native AE layers','write and read keyframes','save AEP','retain project between commands','render PNG','refuse overwrite','recover from JSX failure'],
        projectFile:built.projectFile,composition:built.composition,image:image.image};
    await fs.writeFile(path.join(root,'verification','report.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify({stage:'complete',ok:true,report}));
} catch (error) {
    console.error(error.stack);
    process.exitCode = 1;
} finally { child.stdin.end(); }
