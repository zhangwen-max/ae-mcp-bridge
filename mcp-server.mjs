import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { runJsx, statusScript } from './ae-control.mjs';

const tools = [
    {
        name:'ae_get_status',
        description:'Read the real local Adobe After Effects 2026 version, project path, dirty state, active item, and composition list. Starts AE if necessary.',
        inputSchema:{type:'object', properties:{}, additionalProperties:false},
        annotations:{readOnlyHint:true, destructiveHint:false, openWorldHint:false},
    },
    {
        name:'ae_run_jsx',
        description:'Execute native ExtendScript inside the real local AE 2026. Create/edit compositions, shapes, text, cameras, effects, expressions, keyframes, imports and render queues. Provide code OR an absolute .jsx file path. Code executes inside a function and may return a plain JSON-serializable result. ES3 syntax only. Changes form one undo group. Never close, delete or overwrite existing user work without authorization. Timed-out edits may still execute: inspect status before retrying.',
        inputSchema:{type:'object', properties:{code:{type:'string'}, scriptPath:{type:'string'}, timeoutMs:{type:'integer',minimum:1000,maximum:600000,default:120000}}, additionalProperties:false},
        annotations:{readOnlyHint:false, destructiveHint:true, openWorldHint:false},
    },
    {
        name:'ae_save_project',
        description:'Save the current AE project to an absolute .aep path. Refuses existing destinations unless overwrite=true is explicitly provided. Does not close the project.',
        inputSchema:{type:'object', properties:{projectPath:{type:'string'}, overwrite:{type:'boolean',default:false}}, required:['projectPath'], additionalProperties:false},
        annotations:{readOnlyHint:false, destructiveHint:true, openWorldHint:false},
    },
    {
        name:'ae_export_frame',
        description:'Render a composition frame to a unique PNG; default destination verification/. Does not overwrite. Always create a compressed JPEG preview (longest edge <=1200px and about <=300KB) before viewing any rendered local image.',
        inputSchema:{type:'object', properties:{composition:{type:'string'}, time:{type:'number',minimum:0,default:0}, outputPath:{type:'string'}, timeoutMs:{type:'integer',minimum:1000,maximum:600000,default:120000}},required:['composition'],additionalProperties:false},
        annotations:{readOnlyHint:false, destructiveHint:false, openWorldHint:false},
    },
];

function absoluteFile(value, extension) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('An absolute Windows path is required.');
    if (!value.toLowerCase().endsWith(extension)) throw new Error(`Expected a ${extension} path.`);
    return path.resolve(value);
}

async function callTool(name, args) {
    if (name === 'ae_get_status') return runJsx(statusScript);
    if (name === 'ae_run_jsx') {
        if ((typeof args.code === 'string') === (typeof args.scriptPath === 'string')) throw new Error('Provide exactly one of code or scriptPath.');
        const code = args.scriptPath ? await fs.readFile(absoluteFile(args.scriptPath,'.jsx'),'utf8') : args.code;
        return runJsx(code, {timeoutMs:args.timeoutMs ?? 120000});
    }
    if (name === 'ae_save_project') {
        const target = absoluteFile(args.projectPath,'.aep');
        return runJsx(`var target = new File(${JSON.stringify(target.replaceAll('\\','/'))});
if (target.exists && ${args.overwrite === true ? 'false' : 'true'}) throw new Error("Destination exists; explicit overwrite is required.");
if (!app.project) throw new Error("No project is open.");
if (!target.parent.exists) throw new Error("Destination directory does not exist.");
app.project.save(target);
return {projectFile:app.project.file.fsName, bytes:target.length};`);
    }
    if (name === 'ae_export_frame') {
        if (typeof args.composition !== 'string' || !args.composition.trim()) throw new Error('A composition name is required.');
        const time = args.time ?? 0;
        if (!Number.isFinite(time) || time < 0) throw new Error('time must be a nonnegative number.');
        await fs.mkdir(path.join(root,"verification"),{recursive:true});
        const target = absoluteFile(args.outputPath ?? `${root}/verification/ae-frame-${Date.now()}.png`,'.png');
        const rendered = await runJsx(`var matches = [];
for (var i=1;i<=app.project.numItems;i++) {
    var item = app.project.item(i);
    if (item instanceof CompItem && item.name === ${JSON.stringify(args.composition)}) matches.push(item);
}
if (matches.length !== 1) throw new Error("Expected exactly one matching composition, found " + matches.length);
var comp = matches[0], target = new File(${JSON.stringify(target.replaceAll('\\','/'))});
if (target.exists) throw new Error("Refusing to overwrite an existing image.");
if (!target.parent.exists) throw new Error("Destination directory does not exist.");
if (${time} >= comp.duration) throw new Error("time must be less than composition duration.");
comp.saveFrameToPng(${time},target);
return {image:target.fsName,width:comp.width,height:comp.height,time:${time}};`, {timeoutMs:args.timeoutMs ?? 120000});
        // AE queues frame export until the script yields to its UI. Wait for
        // a complete PNG instead of reading ExtendScript's stale File.length.
        const deadline = Date.now() + (args.timeoutMs ?? 120000);
        while (Date.now() < deadline) {
            try {
                const png = await fs.readFile(target);
                if (png.length > 20 && png.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex'))) {
                    rendered.result.bytes = png.length;
                    return rendered;
                }
            } catch (error) { if (error.code !== 'ENOENT') throw error; }
            await new Promise(resolve => setTimeout(resolve,200));
        }
        throw new Error(`AE frame export did not complete: ${target}`);
    }
    throw new Error(`Unknown tool: ${name}`);
}

function send(message) { process.stdout.write(JSON.stringify(message) + '\n'); }
async function handle(message) {
    if (!Object.hasOwn(message,'id')) return;
    const base = {jsonrpc:'2.0',id:message.id};
    try {
        let result;
        if (message.method === 'initialize') {
            const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
            const requested = message.params?.protocolVersion;
            result = {protocolVersion:versions.includes(requested) ? requested : '2024-11-05',
                capabilities:{tools:{}}, serverInfo:{name:'ae-local-bridge',version:'1.0.0'},
                instructions:'Controls the real local AE 2026 through native JSX. Use ae_get_status before editing existing work. Scripts run in an IIFE and can return plain serializable values. Use ES3 syntax. Use unique output names, preserve existing projects, and never retry a timed-out mutation without inspecting state. No network service, credentials or paid generation is involved.'};
        } else if (message.method === 'ping') result = {};
        else if (message.method === 'tools/list') result = {tools};
        else if (message.method === 'tools/call') {
            try {
                const value = await callTool(message.params?.name,message.params?.arguments ?? {});
                result = {content:[{type:'text',text:JSON.stringify(value,null,2)}],isError:false};
            } catch (error) { result = {content:[{type:'text',text:error.message}],isError:true}; }
        } else { send({...base,error:{code:-32601,message:`Unknown method: ${message.method}`}}); return; }
        send({...base,result});
    } catch (error) { send({...base,error:{code:-32603,message:error.message}}); }
}

const input = readline.createInterface({input:process.stdin,crlfDelay:Infinity});
for await (const line of input) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); }
    catch { send({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}}); continue; }
    await handle(message);
}
