(function () {
        "use strict";
        var xcoder = window.xcoder;
        if (!xcoder || typeof xcoder.setPluginInit !== "function") return;

        var PLUGIN_ID = "xcoder.sketch2code";
        var CSS_ID = PLUGIN_ID.replace(/\./g, "-") + "-css";
        var PAGE_ID = "plugin-sketch2code";

        var page = null;
        var root = null;
        var $canvas = null;
        var ctx = null;
        var $out = null;
        var $props = null;
        var $status = null;

        var tool = "select";
        var shapes = [];
        var selectedId = null;
        var nextId = 1;
        var designW = 375;
        var designH = 640;
        var bg = "#ffffff";
        var scale = 1; // canvas pixels per design px (computed to fit)
        var drag = null; // {mode, id, startX, startY, orig}
        var undoStack = [];

        var TOOLS = [
                ["select", "pointer", "Select / move"],
                ["rect", "symbol-rectangle", "Rectangle"],
                ["ellipse", "symbol-enum-member", "Ellipse"],
                ["line", "remove", "Line"],
                ["text", "text-size", "Text"],
                ["erase", "trash", "Delete a shape"],
        ];

        function t(key, fallback) {
                try {
                        return (window.strings && window.strings[key]) || fallback;
                } catch (e) {
                        return fallback;
                }
        }

        function el(tag, className, text) {
                var node = document.createElement(tag);
                if (className) node.className = className;
                if (text != null) node.textContent = text;
                return node;
        }

        function icon(name) {
                return el("span", "icon codicon-" + name);
        }

        function injectStyle() {
                if (document.getElementById(CSS_ID)) return;
                var style = el("style");
                style.id = CSS_ID;
                style.textContent = [
                        ".skc-wrap{display:flex;flex-direction:column;height:100%;min-height:0}",
                        ".skc-toolbar{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:6px;border-bottom:1px solid rgba(128,128,128,.25)}",
                        ".skc-toolbar .skc-btn{display:inline-flex;align-items:center;gap:4px;padding:6px 8px;border-radius:6px;background:transparent;border:1px solid transparent;color:inherit;cursor:pointer;font-size:13px}",
                        ".skc-toolbar .skc-btn.active{background:rgba(120,120,255,.18);border-color:rgba(120,120,255,.45)}",
                        ".skc-stage{flex:1;overflow:auto;padding:10px;display:flex;justify-content:center;background:repeating-conic-gradient(#0000 0% 25%,rgba(128,128,128,.08) 0% 50%) 0 0/16px 16px}",
                        ".skc-canvas{background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.25);touch-action:none;cursor:crosshair}",
                        ".skc-props{padding:6px 8px;border-top:1px solid rgba(128,128,128,.25);display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px}",
                        ".skc-props label{display:inline-flex;align-items:center;gap:4px}",
                        ".skc-props input[type=text],.skc-props input[type=number]{max-width:110px;padding:3px 6px;border-radius:4px;border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit}",
                        ".skc-props input[type=color]{width:26px;height:24px;padding:0;border:1px solid rgba(128,128,128,.35);border-radius:4px;background:transparent}",
                        ".skc-out{height:30%;max-height:45%;border-top:1px solid rgba(128,128,128,.25);display:flex;flex-direction:column;min-height:100px}",
                        ".skc-out.collapsed{height:auto;min-height:0;flex:0 0 auto}",
                        ".skc-out.collapsed .skc-out pre{display:none}",
                        ".skc-out-toggle{display:inline-flex;align-items:center;gap:4px;padding:4px 6px;border-radius:6px;background:transparent;border:1px solid transparent;color:inherit;cursor:pointer;font-size:12px}",
                        ".skc-out-toggle.active{background:rgba(120,120,255,.18)}",
                        ".skc-out-head{display:flex;gap:4px;align-items:center;padding:4px 6px;flex-wrap:wrap}",
                        ".skc-out pre{flex:1;overflow:auto;margin:0;padding:8px;font-size:11px;line-height:1.5;background:rgba(128,128,128,.07);white-space:pre;user-select:text}",
                        ".skc-status{padding:3px 8px;font-size:11px;opacity:.75}",
                ].join("\n");
                document.head.append(style);
        }

        // ------------------------------------------------------------- model

        function pushUndo() {
                undoStack.push(JSON.stringify(shapes));
                if (undoStack.length > 60) undoStack.shift();
        }

        function undo() {
                if (!undoStack.length) return;
                shapes = JSON.parse(undoStack.pop());
                if (selectedId && !getShape(selectedId)) selectedId = null;
                renderProps();
                draw();
        }

        function getShape(id) {
                for (var i = 0; i < shapes.length; i++) {
                        if (shapes[i].id === id) return shapes[i];
                }
                return null;
        }

        function currentToolShapeDefaults() {
                return {
                        fill: "#e8eefc",
                        stroke: "#5b7fd4",
                        strokeWidth: 3,
                        radius: 8,
                        text: "Text",
                        fontSize: 16,
                        color: "#222222",
                        bold: false,
                };
        }

        // ------------------------------------------------------------ drawing

        function resizeCanvas() {
                if (!$canvas || !$canvas.parentElement) return;
                var pad = 24;
                var availW = $canvas.parentElement.clientWidth - pad;
                var availH = Math.max($canvas.parentElement.clientHeight - pad, 200);
                scale = Math.min(availW / designW, availH / designH, 2);
                scale = Math.max(scale, 0.2);
                $canvas.width = Math.round(designW * scale);
                $canvas.height = Math.round(designH * scale);
                $canvas.style.width = $canvas.width + "px";
                $canvas.style.height = $canvas.height + "px";
                draw();
        }

        function draw() {
                if (!ctx) return;
                ctx.save();
                ctx.scale(scale, scale);
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, designW, designH);
                // design grid every 16px (subtle)
                ctx.strokeStyle = "rgba(0,0,0,0.05)";
                ctx.lineWidth = 1;
                for (var gx = 16; gx < designW; gx += 16) {
                        ctx.beginPath();
                        ctx.moveTo(gx, 0);
                        ctx.lineTo(gx, designH);
                        ctx.stroke();
                }
                for (var gy = 16; gy < designH; gy += 16) {
                        ctx.beginPath();
                        ctx.moveTo(0, gy);
                        ctx.lineTo(designW, gy);
                        ctx.stroke();
                }
                shapes.forEach(function (s) {
                        drawShape(s, s.id === selectedId);
                });
                ctx.restore();
        }

        function drawShape(s, isSelected) {
                ctx.save();
                if (s.type === "line") {
                        ctx.strokeStyle = s.stroke;
                        // strokes are drawn in SCREEN pixels (divide by scale)
                        // so the canvas shows exactly the thickness the generated
                        // CSS border will have — thin faint strokes are gone
                        ctx.lineWidth = Math.max(1, s.strokeWidth) / scale;
                        ctx.beginPath();
                        ctx.moveTo(s.x, s.y);
                        ctx.lineTo(s.x + s.w, s.y + s.h);
                        ctx.stroke();
                } else {
                        if (s.fill && s.fill !== "none") {
                                ctx.fillStyle = s.fill;
                        } else {
                                ctx.fillStyle = "transparent";
                        }
                        ctx.strokeStyle = s.stroke;
                        ctx.lineWidth = Math.max(1, s.strokeWidth) / scale;
                        ctx.beginPath();
                        if (s.type === "ellipse") {
                                var cx = s.x + s.w / 2;
                                var cy = s.y + s.h / 2;
                                ctx.ellipse(cx, cy, Math.max(s.w / 2, 1), Math.max(s.h / 2, 1), 0, 0, Math.PI * 2);
                        } else {
                                var r = Math.max(0, Math.min(s.radius, s.w / 2, s.h / 2));
                                if (typeof ctx.roundRect === "function") {
                                        ctx.roundRect(s.x, s.y, s.w, s.h, r);
                                } else {
                                        ctx.rect(s.x, s.y, s.w, s.h);
                                }
                        }
                        if (s.fill && s.fill !== "none") ctx.fill();
                        if (s.strokeWidth > 0) ctx.stroke();
                        if (s.type === "rect" && s.text) {
                                ctx.fillStyle = s.color;
                                ctx.font = (s.bold ? "bold " : "") + s.fontSize + "px system-ui, sans-serif";
                                ctx.textAlign = "center";
                                ctx.textBaseline = "middle";
                                ctx.fillText(s.text, s.x + s.w / 2, s.y + s.h / 2, s.w - 8);
                        }
                        if (s.type === "text") {
                                ctx.fillStyle = s.color;
                                ctx.font = (s.bold ? "bold " : "") + s.fontSize + "px system-ui, sans-serif";
                                ctx.textAlign = "left";
                                ctx.textBaseline = "alphabetic";
                                ctx.fillText(s.text, s.x, s.y + s.fontSize, s.w || designW - s.x);
                        }
                }
                if (isSelected) {
                        ctx.strokeStyle = "#8a5cf6";
                        ctx.setLineDash([4, 3]);
                        ctx.lineWidth = 1.5 / scale;
                        ctx.strokeRect(s.x - 3, s.y - 3, (s.w || 0) + 6, (s.h || s.strokeWidth || 1) + 6);
                }
                ctx.restore();
        }

        function toDesign(ev) {
                var rect = $canvas.getBoundingClientRect();
                var px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
                var py = (ev.touches ? ev.touches[0].clientY : ev.clientY) - rect.top;
                return {
                        x: Math.max(0, Math.min(designW, px / scale)),
                        y: Math.max(0, Math.min(designH, py / scale)),
                };
        }

        function hitTest(p) {
                for (var i = shapes.length - 1; i >= 0; i--) {
                        var s = shapes[i];
                        var tol = 8;
                        if (s.type === "line") {
                                var x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
                                var dx = x2 - x1, dy = y2 - y1;
                                var len2 = dx * dx + dy * dy || 1;
                                var tParam = ((p.x - x1) * dx + (p.y - y1) * dy) / len2;
                                tParam = Math.max(0, Math.min(1, tParam));
                                var cx = x1 + tParam * dx, cy = y1 + tParam * dy;
                                if (Math.hypot(p.x - cx, p.y - cy) <= tol) return s;
                        } else if (s.type === "text") {
                                var width = s.w || Math.max(60, s.text.length * s.fontSize * 0.6);
                                if (p.x >= s.x - tol && p.x <= s.x + width + tol && p.y >= s.y - tol && p.y <= s.y + s.fontSize + tol) return s;
                        } else {
                                if (p.x >= s.x - tol && p.x <= s.x + s.w + tol && p.y >= s.y - tol && p.y <= s.y + s.h + tol) return s;
                        }
                }
                return null;
        }

        function onPointerDown(ev) {
                if (ev.touches) ev.preventDefault();
                var p = toDesign(ev);
                pushUndo();
                if (tool === "select") {
                        var hit = hitTest(p);
                        selectedId = hit ? hit.id : null;
                        renderProps();
                        if (hit) {
                                drag = { mode: "move", id: hit.id, startX: p.x, startY: p.y, orig: JSON.parse(JSON.stringify(hit)) };
                        }
                        draw();
                        return;
                }
                if (tool === "erase") {
                        var target = hitTest(p);
                        if (target) {
                                shapes = shapes.filter(function (s) { return s.id !== target.id; });
                                if (selectedId === target.id) selectedId = null;
                                renderProps();
                        }
                        draw();
                        return;
                }
                if (tool === "text") {
                        var defaults = currentToolShapeDefaults();
                        undoStack.pop(); // the prompt path pushes its own undo on accept
                        xcoder.require("prompt")("Text", defaults.text, "text", { capitalize: false })
                                .then(function (value) {
                                        if (!value) return;
                                        var shape = {
                                                id: nextId++, type: "text", x: p.x, y: p.y, w: 0, h: 0,
                                                text: value, fontSize: defaults.fontSize,
                                                color: defaults.color, bold: false,
                                                stroke: "none", strokeWidth: 0, radius: 0, fill: "none",
                                        };
                                        shapes.push(shape);
                                        selectedId = shape.id;
                                        renderProps();
                                        draw();
                                })
                                .catch(function () {});
                        return;
                }
                // rect / ellipse / line — drag to draw
                var d = currentToolShapeDefaults();
                var shape = {
                        id: nextId++, type: tool,
                        x: p.x, y: p.y, w: 1, h: 1,
                        fill: tool === "line" ? "none" : d.fill,
                        stroke: d.stroke,
                        strokeWidth: tool === "line" ? 3 : d.strokeWidth,
                        radius: d.radius, text: "", fontSize: d.fontSize,
                        color: d.color, bold: false,
                };
                shapes.push(shape);
                selectedId = shape.id;
                drag = { mode: "resize", id: shape.id, startX: p.x, startY: p.y };
                draw();
        }

        function onPointerMove(ev) {
                if (!drag) return;
                if (ev.touches) ev.preventDefault();
                var p = toDesign(ev);
                var s = getShape(drag.id);
                if (!s) return;
                if (drag.mode === "move") {
                        s.x = Math.round(drag.orig.x + (p.x - drag.startX));
                        s.y = Math.round(drag.orig.y + (p.y - drag.startY));
                } else {
                        s.w = Math.max(1, Math.round(p.x - s.x));
                        s.h = Math.max(1, Math.round(p.y - s.y));
                        if (s.type === "line") {
                                s.w = Math.round(p.x - drag.startX);
                                s.h = Math.round(p.y - drag.startY);
                        }
                }
                draw();
        }

        function onPointerUp() {
                if (drag && drag.mode === "resize") {
                        var s = getShape(drag.id);
                        if (s && s.type !== "line" && (s.w < 4 || s.h < 4)) {
                                // accidental tap while drawing — drop the stub
                                shapes = shapes.filter(function (item) { return item.id !== s.id; });
                                selectedId = null;
                        }
                        renderProps();
                }
                drag = null;
                draw();
        }

        // ------------------------------------------------------- props panel

        function renderProps() {
                if (!$props) return;
                $props.replaceChildren();
                var s = getShape(selectedId);
                if (!s) {
                        $props.appendChild(el("span", "skc-status", t("skc no selection", "Tap a shape to edit its properties")));
                        return;
                }
                $props.appendChild(mkColor("fill", s.fill === "none" ? "#ffffff" : s.fill, function (v) { s.fill = v; }));
                $props.appendChild(mkColor("line", s.stroke === "none" ? "#ffffff" : s.stroke, function (v) { s.stroke = v; }));
                if (s.type !== "line" && s.type !== "text") {
                        $props.appendChild(mkNumber("radius", 0, 200, s.radius, function (v) { s.radius = v; }));
                }
                if (s.type !== "text") {
                        $props.appendChild(mkNumber("stroke", 0, 20, s.strokeWidth, function (v) { s.strokeWidth = v; }));
                }
                if (s.type === "text" || (s.type === "rect" && s.text)) {
                        var textIn = el("input");
                        textIn.type = "text";
                        textIn.value = s.text || "";
                        textIn.placeholder = "text";
                        textIn.addEventListener("input", function () { s.text = textIn.value; draw(); });
                        $props.appendChild(textIn);
                        $props.appendChild(mkNumber("font", 8, 96, s.fontSize, function (v) { s.fontSize = v; }));
                }
                if (s.type !== "line" && s.type !== "text") {
                        $props.appendChild(mkColor("color", s.color, function (v) { s.color = v; }));
                }
                var bold = el("button", "skc-btn" + (s.bold ? " active" : ""), "B");
                bold.type = "button";
                bold.style.fontWeight = "700";
                bold.addEventListener("click", function () { s.bold = !s.bold; renderProps(); draw(); });
                $props.appendChild(bold);
                var dup = el("button", "skc-btn", t("skc duplicate", "Duplicate"));
                dup.type = "button";
                dup.addEventListener("click", function () {
                        pushUndo();
                        var copy = JSON.parse(JSON.stringify(s));
                        copy.id = nextId++;
                        copy.x += 12;
                        copy.y += 12;
                        shapes.push(copy);
                        selectedId = copy.id;
                        renderProps();
                        draw();
                });
                $props.appendChild(dup);
                var del = el("button", "skc-btn", t("skc delete", "Delete"));
                del.type = "button";
                del.addEventListener("click", function () {
                        pushUndo();
                        shapes = shapes.filter(function (item) { return item.id !== s.id; });
                        selectedId = null;
                        renderProps();
                        draw();
                });
                $props.appendChild(del);
                draw();
        }

        function mkColor(label, value, onChange) {
                var wrap = el("label");
                wrap.appendChild(el("span", "", label));
                var input = el("input");
                input.type = "color";
                input.value = value;
                input.addEventListener("input", function () {
                        onChange(input.value);
                        draw();
                });
                wrap.appendChild(input);
                return wrap;
        }

        function mkNumber(label, min, max, value, onChange) {
                var wrap = el("label");
                wrap.appendChild(el("span", "", label));
                var input = el("input");
                input.type = "number";
                input.min = String(min);
                input.max = String(max);
                input.value = String(value);
                input.addEventListener("input", function () {
                        var v = Number(input.value);
                        if (!Number.isFinite(v)) return;
                        onChange(Math.max(min, Math.min(max, v)));
                        draw();
                });
                wrap.appendChild(input);
                return wrap;
        }

        // --------------------------------------------------- code generation

        function escapeHtml(text) {
                return String(text)
                        .replace(/&/g, "&amp;")
                        .replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;");
        }

        function pct(value, total) {
                return Math.round((value / total) * 10000) / 100;
        }

        function generateCode() {
                if (!shapes.length) {
                        return "<!-- " + t("skc empty", "Draw something on the sketch canvas first") + " -->";
                }
                var css = [];
                var html = [];
                css.push(".sketch {");
                css.push("  position: relative;");
                css.push("  width: 100%;");
                css.push("  max-width: " + designW + "px;");
                css.push("  margin: 0 auto;");
                css.push("  aspect-ratio: " + designW + " / " + designH + ";");
                css.push("  background: " + bg + ";");
                css.push("  overflow: hidden;");
                css.push("}");
                css.push(".sketch > * { position: absolute; box-sizing: border-box; }");
                shapes.forEach(function (s, index) {
                        var sel = ".s" + index;
                        css.push(".sketch " + sel + " {");
                        css.push("  left: " + pct(s.x, designW) + "%;");
                        css.push("  top: " + pct(s.y, designH) + "%;");
                        if (s.type === "line") {
                                css.push("  width: " + pct(Math.abs(s.w), designW) + "%;");
                                css.push("  height: 0;");
                                css.push("  border: 0;");
                                css.push("  border-top: " + Math.max(1, s.strokeWidth) + "px solid " + s.stroke + ";");
                                if (s.h !== 0) {
                                        var angle = Math.atan2(s.h, s.w) * 180 / Math.PI;
                                        css.push("  transform: rotate(" + Math.round(angle * 100) / 100 + "deg);");
                                }
                        } else {
                                css.push("  width: " + pct(s.w, designW) + "%;");
                                css.push("  height: " + pct(s.h, designH) + "%;");
                                if (s.type === "ellipse") {
                                        css.push("  border-radius: 50%;");
                                } else if (s.radius) {
                                        css.push("  border-radius: " + s.radius + "px;");
                                }
                                if (s.fill && s.fill !== "none") {
                                        css.push("  background: " + s.fill + ";");
                                }
                                if (s.strokeWidth > 0 && s.stroke !== "none") {
                                        css.push("  border: " + s.strokeWidth + "px solid " + s.stroke + ";");
                                }
                        }
                        css.push("}");
                });
                shapes.forEach(function (s, index) {
                        var tag = "div";
                        var classes = "s" + index;
                        var inner = "";
                        if (s.type === "text") {
                                tag = s.fontSize >= 24 ? "h2" : s.fontSize >= 19 ? "h3" : "p";
                                css.push(".sketch ." + classes + " {");
                                css.push("  font-size: " + s.fontSize + "px;");
                                css.push("  color: " + s.color + ";");
                                if (s.bold) css.push("  font-weight: 700;");
                                css.push("  margin: 0;");
                                css.push("}");
                                inner = escapeHtml(s.text);
                        } else if (s.type === "rect" && s.text) {
                                tag = "button";
                                css.push(".sketch ." + classes + " {");
                                css.push("  display: flex;");
                                css.push("  align-items: center;");
                                css.push("  justify-content: center;");
                                css.push("  font-size: " + s.fontSize + "px;");
                                css.push("  color: " + s.color + ";");
                                if (s.bold) css.push("  font-weight: 700;");
                                css.push("  font-family: inherit;");
                                css.push("}");
                                inner = escapeHtml(s.text);
                        }
                        html.push("  <" + tag + ' class="' + classes + '">' + inner + "</" + tag + ">");
                });
                var body = html.join("\n");
                return [
                        "<!-- Generated by XCoder Sketch2Code (" + designW + "x" + designH + ") -->",
                        "<style>",
                        css.join("\n"),
                        "</style>",
                        "",
                        '<div class="sketch">',
                        body,
                        "</div>",
                ].join("\n");
        }

        function showOutput() {
                var code = generateCode();
                if ($out) $out.textContent = code;
                if ($status) {
                        $status.textContent = shapes.length
                                ? shapes.length + " shape(s) · " + code.length + " chars"
                                : t("skc empty", "Draw something on the sketch canvas first");
                }
        }

        function copyCode() {
                var code = generateCode();
                if (!shapes.length) {
                        xcoder.require("toast")(t("skc empty", "Draw something on the sketch canvas first"), 2500);
                        return;
                }
                xcoder.require("clipboard")(code);
                xcoder.require("toast")(t("skc copied", "Code copied to clipboard"), 2000);
        }

        function insertIntoEditor() {
                var code = generateCode();
                var editor = window.editorManager && window.editorManager.editor;
                if (!editor) {
                        xcoder.require("toast")(t("skc no editor", "Open a file first"), 2500);
                        return;
                }
                if (!shapes.length) {
                        xcoder.require("toast")(t("skc empty", "Draw something on the sketch canvas first"), 2500);
                        return;
                }
                var range = editor.state.selection.main;
                editor.dispatch({
                        changes: { from: range.from, to: range.to, insert: code },
                        selection: { anchor: range.from + code.length },
                        scrollIntoView: true,
                });
                xcoder.require("toast")(t("skc inserted", "Code inserted into the editor"), 2000);
        }

        function saveFile(openAfter) {
                if (!shapes.length) {
                        xcoder.require("toast")(t("skc empty", "Draw something on the sketch canvas first"), 2500);
                        return;
                }
                var code = generateCode();
                var Url = xcoder.require("Url");
                var downloadManager = xcoder.require("downloadManager");
                var defaultPath = Url.join(downloadManager.defaultDownloadDir(), "sketch-" + designW + "x" + designH + ".html");
                xcoder.require("prompt")(t("skc save as", "Save as"), defaultPath, "text")
                        .then(function (path) {
                                if (!path) return;
                                var fs = xcoder.require("fsOperation");
                                downloadManager.ensureDirDeep(Url.dirname(path))
                                        .then(function () {
                                                var fileFs = fs(path);
                                                return fileFs.exists().then(function (exists) {
                                                        if (exists) return fileFs.writeFile(code);
                                                        return fs(Url.dirname(path)).createFile(Url.basename(path), code);
                                                });
                                        })
                                        .then(function () {
                                                xcoder.require("toast")(t("skc saved", "Saved") + ": " + path, 2500);
                                                if (openAfter) {
                                                        try {
                                                                new xcoder.EditorFile(path, { render: true });
                                                        } catch (e) {
                                                                console.error(e);
                                                        }
                                                }
                                        })
                                        .catch(function (error) {
                                                xcoder.require("toast")(String((error && error.message) || error), 3000);
                                        });
                        })
                        .catch(function () {});
        }

        // -------------------------------------------------------------- UI

        function buildRoot() {
                root = el("div", "skc-wrap");

                // toolbar
                var toolbar = el("div", "skc-toolbar");
                TOOLS.forEach(function (pair) {
                        var name = pair[0], glyph = pair[1], label = pair[2];
                        var btn = el("button", "skc-btn" + (tool === name ? " active" : ""));
                        btn.type = "button";
                        btn.dataset.tool = name;
                        btn.appendChild(icon(glyph));
                        btn.appendChild(document.createTextNode(label));
                        btn.addEventListener("click", function () {
                                tool = name;
                                toolbar.querySelectorAll(".skc-btn[data-tool]").forEach(function ($b) {
                                        $b.classList.toggle("active", $b.dataset.tool === name);
                                });
                        });
                        toolbar.appendChild(btn);
                });
                var undoBtn = el("button", "skc-btn");
                undoBtn.type = "button";
                undoBtn.appendChild(icon("discard"));
                undoBtn.appendChild(document.createTextNode(t("skc undo", "Undo")));
                undoBtn.addEventListener("click", undo);
                toolbar.appendChild(undoBtn);

                var sizeSel = el("select");
                sizeSel.style.cssText = "padding:4px;border-radius:6px;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.35)";
                [["320x480", 320, 480], ["375x640", 375, 640], ["768x900", 768, 900], ["1024x700", 1024, 700], ["1280x720", 1280, 720]].forEach(function (opt) {
                        var o = el("option", "", opt[0]);
                        o.value = opt[1] + "x" + opt[2];
                        sizeSel.append(o);
                });
                sizeSel.value = designW + "x" + designH;
                sizeSel.addEventListener("change", function () {
                        var parts = sizeSel.value.split("x");
                        designW = Number(parts[0]);
                        designH = Number(parts[1]);
                        resizeCanvas();
                });
                toolbar.appendChild(sizeSel);

                var bgInput = el("input");
                bgInput.type = "color";
                bgInput.value = bg;
                bgInput.title = "Canvas background";
                bgInput.addEventListener("input", function () {
                        bg = bgInput.value;
                        draw();
                        showOutput();
                });
                toolbar.appendChild(bgInput);

                var genBtn = el("button", "skc-btn");
                genBtn.type = "button";
                genBtn.appendChild(icon("codegen"));
                genBtn.appendChild(document.createTextNode(t("skc generate", "Generate")));
                genBtn.addEventListener("click", showOutput);
                toolbar.appendChild(genBtn);

                var copyBtn = el("button", "skc-btn");
                copyBtn.type = "button";
                copyBtn.appendChild(icon("copy"));
                copyBtn.appendChild(document.createTextNode(t("skc copy", "Copy")));
                copyBtn.addEventListener("click", copyCode);
                toolbar.appendChild(copyBtn);

                var insertBtn = el("button", "skc-btn");
                insertBtn.type = "button";
                insertBtn.appendChild(icon("arrow-circle-right"));
                insertBtn.appendChild(document.createTextNode(t("skc insert", "Insert")));
                insertBtn.addEventListener("click", insertIntoEditor);
                toolbar.appendChild(insertBtn);

                var saveBtn = el("button", "skc-btn");
                saveBtn.type = "button";
                saveBtn.appendChild(icon("save"));
                saveBtn.appendChild(document.createTextNode(t("skc save", "Save")));
                saveBtn.addEventListener("click", function () { saveFile(false); });
                toolbar.appendChild(saveBtn);

                root.appendChild(toolbar);

                // canvas stage
                var stage = el("div", "skc-stage");
                $canvas = el("canvas", "skc-canvas");
                ctx = $canvas.getContext("2d");
                stage.appendChild($canvas);
                root.appendChild(stage);

                $canvas.addEventListener("mousedown", onPointerDown);
                $canvas.addEventListener("mousemove", onPointerMove);
                window.addEventListener("mouseup", onPointerUp);
                $canvas.addEventListener("touchstart", onPointerDown, { passive: false });
                $canvas.addEventListener("touchmove", onPointerMove, { passive: false });
                $canvas.addEventListener("touchend", onPointerUp);

                // props
                $props = el("div", "skc-props");
                root.appendChild($props);

                // output
                var outWrap = el("div", "skc-out collapsed");
                var outHead = el("div", "skc-out-head");
                outHead.appendChild(el("strong", "", "HTML + CSS"));
                var outToggle = el("button", "skc-out-toggle");
                outToggle.type = "button";
                outToggle.appendChild(icon("chevron-down"));
                outToggle.appendChild(document.createTextNode(t("skc output", "Show code")));
                outToggle.addEventListener("click", function () {
                        var collapsed = outWrap.classList.toggle("collapsed");
                        outToggle.classList.toggle("active", !collapsed);
                        outToggle.replaceChildren();
                        outToggle.appendChild(icon("chevron-down"));
                        outToggle.appendChild(document.createTextNode(
                                collapsed ? t("skc output", "Show code") : t("skc hide output", "Hide code"),
                        ));
                        if (!collapsed) showOutput();
                        else resizeCanvas();
                }
                );
                outHead.appendChild(outToggle);
                var refresh = el("button", "skc-btn");
                refresh.type = "button";
                refresh.appendChild(icon("refresh"));
                refresh.appendChild(document.createTextNode(t("skc refresh", "Refresh")));
                refresh.addEventListener("click", showOutput);
                outHead.appendChild(refresh);
                $status = el("span", "skc-status", "");
                outHead.appendChild($status);
                outWrap.appendChild(outHead);
                $out = el("pre");
                $out.textContent = "<!-- " + t("skc empty", "Draw something on the sketch canvas first") + " -->";
                outWrap.appendChild($out);
                root.appendChild(outWrap);

                window.addEventListener("resize", onWinResize);

                renderProps();
        }

        function onWinResize() {
                if (page && page.isConnected) resizeCanvas();
        }

        function openPage() {
                if (page && page.isConnected) return page;
                injectStyle();
                if (!root) buildRoot();
                var strings = window.strings || {};
                var Page = xcoder.require("page");
                var close = el("span", "icon close skc-close");
                close.setAttribute("role", "button");
                close.addEventListener("click", function () {
                        if (page) page.hide();
                });
                page = Page(strings["sketch2code"] || "Sketch2Code", { tail: close });
                page.append(root);
                app.append(page);
                page.onhide = function () {
                        window.actionStack.remove(PAGE_ID);
                        page = null;
                };
                window.actionStack.push({
                        id: PAGE_ID,
                        action: function () {
                                if (page) page.hide();
                        },
                });
                requestAnimationFrame(resizeCanvas);
                return page;
        }

        xcoder.setPluginInit(PLUGIN_ID, function () {
                var strings = window.strings || {};
                var title = strings["sketch2code"] || "Sketch2Code";

                injectStyle();

                xcoder.addCommand({
                        name: "sketch2code:open",
                        description: "Sketch a UI and generate responsive HTML + CSS",
                        exec: function () {
                                openPage();
                                return true;
                        },
                });

                var sidebarAppsApi = xcoder.require("sidebarApps");
                if (sidebarAppsApi && typeof sidebarAppsApi.add === "function") {
                        sidebarAppsApi.add(
                                "cod:layout",
                                "plugin-sketch2code",
                                title,
                                function () {},
                                false,
                                function () {
                                        openPage();
                                },
                                { launcher: true },
                        );
                }

                xcoder.setPluginUnmount(PLUGIN_ID, function () {
                        xcoder.removeCommand("sketch2code:open");
                        try { sidebarAppsApi.remove("plugin-sketch2code"); } catch (e) {}
                        window.removeEventListener("resize", onWinResize);
                        var style = document.getElementById(CSS_ID);
                        if (style) style.remove();
                        page = null;
                        root = null;
                        $canvas = null;
                        ctx = null;
                        $out = null;
                        shapes = [];
                        selectedId = null;
                });
        });
})();
