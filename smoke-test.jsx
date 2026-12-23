// Native AE integration check. Never replaces an existing project or file.
var outFolder = new Folder(OUTPUT_DIR);
if (!outFolder.exists && !outFolder.create()) throw new Error("Cannot create verification folder.");
if (!app.project) app.newProject();
if (app.project.numItems !== 0 || app.project.file) {
    var ownTest = app.project.file && app.project.file.parent.fsName === outFolder.fsName && /^ae-connection-test-\d+\.aep$/.test(app.project.file.name);
    if (!ownTest || app.project.dirty) throw new Error("Smoke test requires an empty project or a clean prior bridge test project; existing work was preserved.");
}
var suffix = String(new Date().getTime());
var comp = app.project.items.addComp("AE_connection_test_" + suffix,1920,1080,1,3,30);
comp.bgColor = [0.025,0.035,0.055];
var bg = comp.layers.addSolid([0.025,0.035,0.055],"Background",1920,1080,1,3);
var shape = comp.layers.addShape();
shape.name = "Animated_Gold_Circle";
var group = shape.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
var contents = group.property("ADBE Vectors Group");
var ellipse = contents.addProperty("ADBE Vector Shape - Ellipse");
ellipse.property("ADBE Vector Ellipse Size").setValue([140,140]);
var fill = contents.addProperty("ADBE Vector Graphic - Fill");
fill.property("ADBE Vector Fill Color").setValue([0.9,0.68,0.28,1]);
var position = shape.property("ADBE Transform Group").property("ADBE Position");
position.setValueAtTime(0,[400,680]);
position.setValueAtTime(1.5,[1520,680]);
position.setValueAtTime(3,[400,680]);
for (var k=1;k<=position.numKeys;k++) {
    position.setTemporalEaseAtKey(k,[new KeyframeEase(0,65)],[new KeyframeEase(0,65)]);
}
var text = comp.layers.addText("AE 2026 · 已连接");
text.name = "Connection_Status";
var source = text.property("ADBE Text Properties").property("ADBE Text Document");
var doc = source.value;
doc.font = "MicrosoftYaHei";
doc.fontSize = 94;
doc.fillColor = [0.94,0.96,1];
doc.justification = ParagraphJustification.CENTER_JUSTIFY;
source.setValue(doc);
text.property("ADBE Transform Group").property("ADBE Position").setValue([960,420]);
var sub = comp.layers.addText("合成 / 图层 / 关键帧 / 工程保存");
sub.name = "Verified_Operations";
var subSource = sub.property("ADBE Text Properties").property("ADBE Text Document");
var subDoc = subSource.value;
subDoc.font = "MicrosoftYaHei";
subDoc.fontSize = 40;
subDoc.fillColor = [0.55,0.63,0.73];
subDoc.justification = ParagraphJustification.CENTER_JUSTIFY;
subSource.setValue(subDoc);
sub.property("ADBE Transform Group").property("ADBE Position").setValue([960,500]);
comp.time = 1.5;
comp.openInViewer();
var destination = new File(outFolder.fsName + "/ae-connection-test-" + suffix + ".aep");
if (destination.exists) throw new Error("Refusing to overwrite existing test project.");
app.project.save(destination);
var result = {projectFile:destination.fsName,composition:comp.name,
    width:comp.width,height:comp.height,layers:comp.numLayers,
    positionKeyframes:position.numKeys,
    positions:[position.valueAtTime(0,false),position.valueAtTime(1.5,false)],
    savedBytes:destination.length};
if (comp.numLayers !== 4 || position.numKeys !== 3 || destination.length <= 0) throw new Error("Integration check failed.");
return result;
