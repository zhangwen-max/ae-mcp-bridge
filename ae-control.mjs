import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const executable = 'C:/Program Files/Adobe/Adobe After Effects 2026/Support Files/AfterFX.exe';
let pending = Promise.resolve();
const execFileAsync = promisify(execFile);

async function ensureDesktop() {
    const { stdout } = await execFileAsync('tasklist.exe',['/FI','IMAGENAME eq AfterFX.exe','/FO','CSV','/NH'],{windowsHide:true});
    if (/"AfterFX\.exe"/i.test(stdout)) return;
    // Starting AE with -r as its FIRST invocation creates a transient scripting
    // instance. Start a normal desktop instance first so edits persist.
    const desktop = spawn(executable,[],{stdio:'ignore',windowsHide:true,detached:true});
    const started = new Promise((resolve,reject) => { desktop.once('spawn',resolve); desktop.once('error',reject); });
    await started;
    desktop.unref();
    await new Promise(resolve => setTimeout(resolve,2500));
}

const encoder = String.raw`
function encode(v) {
    if (v === null || typeof v === "undefined") return "null";
    if (typeof v === "string") return '"' + v.replace(/[\\"\u0000-\u001f]/g, function(c) {
        return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
    }) + '"';
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "number") return isFinite(v) ? String(v) : "null";
    var a = [], k;
    if (v instanceof Array) {
        for (k = 0; k < v.length; k++) a.push(encode(v[k]));
        return "[" + a.join(",") + "]";
    }
    for (k in v) if (v.hasOwnProperty(k)) a.push(encode(k) + ":" + encode(v[k]));
    return "{" + a.join(",") + "}";
}`;

export const statusScript = `
var comps = [];
if (app.project) for (var i = 1; i <= app.project.numItems; i++) {
    var item = app.project.item(i);
    if (item instanceof CompItem) comps.push({id:item.id, name:item.name,
        width:item.width, height:item.height, duration:item.duration,
        frameRate:item.frameRate, layers:item.numLayers});
}
return {application:"Adobe After Effects", version:app.version, language:app.isoLanguage,
    fileAccess:app.preferences.getPrefAsLong("Main Pref Section v2", "Pref_SCRIPTING_FILE_NETWORK_SECURITY"),
    projectFile:app.project && app.project.file ? app.project.file.fsName : null,
    projectDirty:app.project ? app.project.dirty : false,
    activeItem:app.project && app.project.activeItem ? app.project.activeItem.name : null,
    compositions:comps};`;

function makeWrapper(code, responsePath) {
    return `(function () {\n${encoder}\n` +
        `var result, undoStarted = false;\ntry {\n` +
        `    app.beginUndoGroup("Codex AE automation"); undoStarted = true;\n` +
        `    var value = (function () {\n${code}\n})();\n` +
        `    result = {ok:true, version:app.version, result:value};\n` +
        `} catch (e) {\n    result = {ok:false, error:String(e), line:e.line || null, file:e.fileName || null};\n` +
        `} finally {\n    if (undoStarted) app.endUndoGroup();\n}\n` +
        `var target = new File(${JSON.stringify(responsePath.replaceAll('\\', '/'))});\n` +
        `var temporary = new File(target.fsName + ".tmp");\n` +
        `temporary.encoding = "UTF-8";\n` +
        `if (!temporary.open("w")) throw new Error("Cannot write bridge response: " + temporary.error);\n` +
        `temporary.write(encode(result)); temporary.close();\n` +
        `if (!temporary.rename(target.name)) throw new Error("Cannot commit bridge response: " + temporary.error);\n` +
        `})();\n`;
}

async function execute(code, timeoutMs) {
    if (typeof code !== 'string' || !code.trim()) throw new Error('A nonempty JSX script is required.');
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) throw new Error('timeoutMs must be 1000..600000.');
    await fs.access(executable);
    await ensureDesktop();
    const requestDir = path.join(root, 'requests');
    await fs.mkdir(requestDir, { recursive: true });
    const id = `${Date.now()}-${randomUUID()}`;
    const scriptPath = path.join(requestDir, `${id}.jsx`);
    const responsePath = path.join(requestDir, `${id}.json`);
    await fs.writeFile(scriptPath, '\ufeff' + makeWrapper(code, responsePath), 'utf8');
    const child = spawn(executable, ['-r', scriptPath], { stdio:'ignore', windowsHide:true, detached:true });
    let launchError;
    child.on('error', error => { launchError = error; });
    child.unref();
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (launchError) throw launchError;
        try {
            const response = JSON.parse((await fs.readFile(responsePath, 'utf8')).replace(/^\ufeff/, ''));
            if (!response.ok) throw new Error(`${response.error} (JSX line ${response.line ?? 'unknown'})`);
            return { ...response, requestId:id };
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new Error(`AE did not return within ${timeoutMs / 1000}s. Check AE for startup/sign-in/modal dialogs. Request: ${scriptPath}. It may still execute later; inspect before retrying edits.`);
}

export function runJsx(code, { timeoutMs = 120000 } = {}) {
    const operation = pending.then(() => execute(code, timeoutMs));
    pending = operation.catch(() => {});
    return operation;
}

async function main() {
    const [command, ...args] = process.argv.slice(2);
    let code;
    if (command === 'status') code = statusScript;
    else if (command === 'run' && args.length === 1) code = await fs.readFile(path.resolve(args[0]), 'utf8');
    else { process.stdout.write('Usage:\n  node ae-control.mjs status\n  node ae-control.mjs run <script.jsx>\n'); process.exitCode = 2; return; }
    process.stdout.write(JSON.stringify(await runJsx(code), null, 2) + '\n');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
}
