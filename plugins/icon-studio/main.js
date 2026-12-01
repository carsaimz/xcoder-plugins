(function () {
        "use strict";
        var xcoder = window.xcoder;
        if (!xcoder || typeof xcoder.setPluginInit !== "function") return;

        var PLUGIN_ID = "xcoder.icon-studio";
        var CSS_ID = PLUGIN_ID.replace(/\./g, "-") + "-css";
        var PAGE_ID = "plugin-icon-studio";

        var page = null;
        var root = null;
        var $canvas = null;
        var ctx = null;
        var $code = null;
        var $preview = null;
        var $status = null;

        var tool = "select";
        var gridSize = 24; // design units (viewBox = gridSize x gridSize)
        var zoom = 18; // canvas px per grid unit
        var shapes = [];
        var selectedId = null;
        var nextId = 1;
        var bgColor = "none";
        var polygonPoints = [];
        var drag = null;
        var undoStack = [];

        var TOOLS = [
                ["select", "pointer", "Select / move"],
                ["rect", "symbol-rectangle", "Rectangle"],
                ["circle", "circle-filled", "Circle"],
                ["line", "remove", "Line"],
                ["poly", "dash", "Polygon"],
                ["free", "wand", "Freehand"],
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
                        ".ics-wrap{display:flex;flex-direction:column;height:100%;min-height:0}",
                        ".ics-toolbar{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:6px;border-bottom:1px solid rgba(128,128,128,.25)}",
                        ".ics-toolbar .ics-btn{display:inline-flex;align-items:center;gap:4px;padding:6px 8px;border-radius:6px;background:transparent;border:1px solid transparent;color:inherit;cursor:pointer;font-size:13px}",
                        ".ics-toolbar .ics-btn.active{background:rgba(120,120,255,.18);border-color:rgba(120,120,255,.45)}",
                        ".ics-stage{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;align-items:center;gap:10px;background:repeating-conic-gradient(#0000 0% 25%,rgba(128,128,128,.08) 0% 50%) 0 0/16px 16px}",
                        ".ics-canvas{background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.25);touch-action:none;cursor:crosshair;image-rendering:pixelated}",
                        ".ics-preview{display:flex;gap:10px;align-items:flex-end}",
                        ".ics-preview .ics-chip{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px;opacity:.8}",
                        ".ics-props{padding:6px 8px;border-top:1px solid rgba(128,128,128,.25);display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px}",
                        ".ics-props label{display:inline-flex;align-items:center;gap:4px}",
                        ".ics-props input[type=color]{width:26px;height:24px;padding:0;border:1px solid rgba(128,128,128,.35);border-radius:4px;background:transparent}",
                        ".ics-props input[type=number]{max-width:64px;padding:3px 6px;border-radius:4px;border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit}",
                        ".ics-out{height:30%;max-height:45%;border-top:1px solid rgba(128,128,128,.25);display:flex;flex-direction:column;min-height:100px}",
                        ".ics-out.collapsed{height:auto;min-height:0;flex:0 0 auto}",
                        ".ics-out.collapsed .ics-out pre,.ics-out.collapsed .ics-preview{display:none}",
                        ".ics-out-toggle{display:inline-flex;align-items:center;gap:4px;padding:4px 6px;border-radius:6px;background:transparent;border:1px solid transparent;color:inherit;cursor:pointer;font-size:12px}",
                        ".ics-out-toggle.active{background:rgba(120,120,255,.18)}",
                        ".ics-out-head{display:flex;gap:4px;align-items:center;padding:4px 6px;flex-wrap:wrap}",
                        ".ics-out pre{flex:1;overflow:auto;margin:0;padding:8px;font-size:11px;line-height:1.5;background:rgba(128,128,128,.07);white-space:pre;user-select:text}",
                        ".ics-status{padding:3px 8px;font-size:11px;opacity:.75}",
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
                polygonPoints = [];
                draw();
                showCode();
        }

        function getShape(id) {
                for (var i = 0; i < shapes.length; i++) {
                        if (shapes[i].id === id) return shapes[i];
                }
                return null;
        }

        function defaults() {
                return {
                        fill: "#4f8cff",
                        stroke: "#1e3a5f",
                        strokeWidth: 2,
                        rounded: true,
                };
        }

        // ------------------------------------------------------------ drawing

        /** Fits the grid into the stage: the drawing area always fills the
         * available window instead of being a fixed 432px square. */
        function fitZoom() {
                if (!$canvas || !$canvas.parentElement) return;
                var stage = $canvas.parentElement;
                var availW = Math.max(stage.clientWidth - 24, 120);
                var availH = Math.max(stage.clientHeight - 70, 120);
                var fitted = Math.floor(Math.min(availW, availH) / gridSize);
                zoom = Math.max(4, Math.min(28, fitted));
        }

        function resizeCanvas() {
                if (!$canvas) return;
                fitZoom();
                $canvas.width = gridSize * zoom;
                $canvas.height = gridSize * zoom;
                $canvas.style.width = $canvas.width + "px";
                $canvas.style.height = $canvas.height + "px";
                draw();
        }

        function draw() {
                if (!ctx) return;
                var size = gridSize * zoom;
                ctx.clearRect(0, 0, size, size);
                // checkerboard shows transparency
                var cell = Math.max(4, zoom);
                for (var y = 0; y * cell < size; y++) {
                        for (var x = 0; x * cell < size; x++) {
                                ctx.fillStyle = (x + y) % 2 ? "rgba(128,128,128,.12)" : "#ffffff";
                                ctx.fillRect(x * cell, y * cell, cell, cell);
                        }
                }
                ctx.save();
                ctx.scale(zoom, zoom);
                if (bgColor !== "none") {
                        ctx.fillStyle = bgColor;
                        ctx.fillRect(0, 0, gridSize, gridSize);
                }
                shapes.forEach(function (s) { drawShape(s, s.id === selectedId); });
                ctx.restore();
                // grid lines
                ctx.strokeStyle = "rgba(0,0,0,0.07)";
                ctx.lineWidth = 1;
                for (var g = 1; g < gridSize; g++) {
                        ctx.beginPath();
                        ctx.moveTo(g * zoom, 0);
                        ctx.lineTo(g * zoom, size);
                        ctx.stroke();
                        ctx.beginPath();
                        ctx.moveTo(0, g * zoom);
                        ctx.lineTo(size, g * zoom);
                        ctx.stroke();
                }
                // in-progress polygon
                if (polygonPoints.length) {
                        ctx.strokeStyle = "#8a5cf6";
                        ctx.setLineDash([3, 3]);
                        ctx.beginPath();
                        polygonPoints.forEach(function (p, i) {
                                if (!i) ctx.moveTo(p[0] * zoom, p[1] * zoom);
                                else ctx.lineTo(p[0] * zoom, p[1] * zoom);
                        });
                        ctx.stroke();
                        ctx.setLineDash([]);
                }
            }

        /** NOTE: called inside draw()'s zoom-scaled context — coordinates are
         * grid units. The previous double ctx.scale(zoom, zoom) compounded to
         * zoom² and pushed every shape off-canvas (nothing was visible). */
        function drawShape(s, isSelected) {
                ctx.save();
                ctx.lineCap = s.rounded ? "round" : "butt";
                ctx.lineJoin = "round";
                if (s.type === "rect") {
                        if (s.fill !== "none") {
                                ctx.fillStyle = s.fill;
                                ctx.fillRect(s.x, s.y, s.w, s.h);
                        }
                        if (s.strokeWidth > 0) {
                                ctx.strokeStyle = s.stroke;
                                ctx.lineWidth = s.strokeWidth;
                                ctx.strokeRect(s.x, s.y, s.w, s.h);
                        }
                } else if (s.type === "circle") {
                        ctx.beginPath();
                        ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, Math.max(s.w / 2, 0.1), Math.max(s.h / 2, 0.1), 0, 0, Math.PI * 2);
                        if (s.fill !== "none") {
                                ctx.fillStyle = s.fill;
                                ctx.fill();
                        }
                        if (s.strokeWidth > 0) {
                                ctx.strokeStyle = s.stroke;
                                ctx.lineWidth = s.strokeWidth;
                                ctx.stroke();
                        }
                } else if (s.type === "line") {
                        ctx.strokeStyle = s.stroke;
                        ctx.lineWidth = s.strokeWidth;
                        ctx.beginPath();
                        ctx.moveTo(s.x, s.y);
                        ctx.lineTo(s.x + s.w, s.y + s.h);
                        ctx.stroke();
                } else if (s.type === "poly" || s.type === "free") {
                        var pts = s.points;
                        if (pts && pts.length > 1) {
                                ctx.beginPath();
                                ctx.moveTo(pts[0][0], pts[0][1]);
                                for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
                                if (s.closed) ctx.closePath();
                                if (s.fill !== "none" && s.closed) {
                                        ctx.fillStyle = s.fill;
                                        ctx.fill();
                                }
                                if (s.strokeWidth > 0) {
                                        ctx.strokeStyle = s.stroke;
                                        ctx.lineWidth = s.strokeWidth;
                                        ctx.stroke();
                                }
                        }
                }
                if (isSelected) {
                        ctx.strokeStyle = "#8a5cf6";
                        ctx.lineWidth = 1 / zoom;
                        ctx.setLineDash([3 / zoom, 2 / zoom]);
                        ctx.strokeRect(s.x - 0.4, s.y - 0.4, (s.w || 0.8) + 0.8, (s.h || 0.8) + 0.8);
                }
                ctx.restore();
        }

        function toGrid(ev) {
                var rect = $canvas.getBoundingClientRect();
                var px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
                var py = (ev.touches ? ev.touches[0].clientY : ev.clientY) - rect.top;
                var round = tool === "free" ? function (v) { return Math.round(v * 10) / 10; } : Math.round;
                return {
                        x: round(Math.max(0, Math.min(gridSize, px / zoom))),
                        y: round(Math.max(0, Math.min(gridSize, py / zoom))),
                };
        }

        function hitTest(p) {
                for (var i = shapes.length - 1; i >= 0; i--) {
                        var s = shapes[i];
                        if (p.x >= s.x - 0.6 && p.x <= s.x + (s.w || 0.6) + 0.6 && p.y >= s.y - 0.6 && p.y <= s.y + (s.h || 0.6) + 0.6) return s;
                }
                return null;
        }

        function onPointerDown(ev) {
                if (ev.touches) ev.preventDefault();
                var p = toGrid(ev);
                var d = defaultsCache;
                if (tool === "select") {
                        var hit = hitTest(p);
                        selectedId = hit ? hit.id : null;
                        if (hit) drag = { mode: "move", id: hit.id, startX: p.x, startY: p.y, orig: JSON.parse(JSON.stringify(hit)) };
                        draw();
                        return;
                }
                if (tool === "erase") {
                        var target = hitTest(p);
                        if (target) {
                                pushUndo();
                                shapes = shapes.filter(function (s) { return s.id !== target.id; });
                                if (selectedId === target.id) selectedId = null;
                        }
                        draw();
                        showCode();
                        return;
                }
                if (tool === "poly") {
                        if (!polygonPoints.length) pushUndo();
                        polygonPoints.push([p.x, p.y]);
                        draw();
                        return;
                }
                pushUndo();
                if (tool === "free") {
                        var shape = {
                                id: nextId++, type: "free", x: p.x, y: p.y, w: 0, h: 0,
                                points: [[p.x, p.y]], closed: false,
                                fill: "none", stroke: d.stroke, strokeWidth: d.strokeWidth, rounded: true,
                        };
                        shapes.push(shape);
                        selectedId = shape.id;
                        drag = { mode: "free", id: shape.id };
                        draw();
                        return;
                }
                var shape = {
                        id: nextId++,
                        type: tool === "circle" ? "circle" : tool,
                        x: p.x, y: p.y, w: 0.01, h: 0.01,
                        fill: tool === "line" ? "none" : d.fill,
                        stroke: d.stroke,
                        strokeWidth: tool === "line" ? d.strokeWidth : d.strokeWidth,
                        rounded: d.rounded,
                };
                shapes.push(shape);
                selectedId = shape.id;
                drag = { mode: "resize", id: shape.id };
                draw();
        }

        function onPointerMove(ev) {
                if (!drag) return;
                if (ev.touches) ev.preventDefault();
                var p = toGrid(ev);
                var s = getShape(drag.id);
                if (!s) return;
                if (drag.mode === "move") {
                        var dx = p.x - drag.startX;
                        var dy = p.y - drag.startY;
                        s.x = Math.round((drag.orig.x + dx) * 10) / 10;
                        s.y = Math.round((drag.orig.y + dy) * 10) / 10;
                        if (s.points) {
                                s.points = drag.orig.points.map(function (pt) {
                                        return [Math.round((pt[0] + dx) * 10) / 10, Math.round((pt[1] + dy) * 10) / 10];
                                });
                                recomputeBounds(s);
                        }
                } else if (drag.mode === "free") {
                        s.points.push([p.x, p.y]);
                        recomputeBounds(s);
                } else {
                        s.w = Math.max(0.01, Math.round((p.x - s.x) * 10) / 10);
                        s.h = Math.max(0.01, Math.round((p.y - s.y) * 10) / 10);
                }
                draw();
            }

        function recomputeBounds(s) {
                var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                (s.points || []).forEach(function (pt) {
                        if (pt[0] < minX) minX = pt[0];
                        if (pt[1] < minY) minY = pt[1];
                        if (pt[0] > maxX) maxX = pt[0];
                        if (pt[1] > maxY) maxY = pt[1];
                });
                if (minX !== Infinity) {
                        s.x = minX;
                        s.y = minY;
                        s.w = maxX - minX;
                        s.h = maxY - minY;
                }
        }

        function onPointerUp() {
                if (drag && drag.mode === "resize") {
                        var s = getShape(drag.id);
                        if (s && (s.w < 0.4 || s.h < 0.4) && s.type !== "line") {
                                shapes = shapes.filter(function (item) { return item.id !== s.id; });
                                selectedId = null;
                        }
                }
                drag = null;
                draw();
                showCode();
        }

        // ------------------------------------------------------- SVG output

        function num(v) {
                return Math.round(v * 100) / 100;
        }

        function buildSvg() {
                var children = [];
                if (bgColor !== "none") {
                        children.push('  <rect width="' + gridSize + '" height="' + gridSize + '" fill="' + bgColor + '"/>');
                }
                shapes.forEach(function (s) {
                        if (s.type === "rect") {
                                children.push(
                                        '  <rect x="' + num(s.x) + '" y="' + num(s.y) + '" width="' + num(s.w) + '" height="' + num(s.h) + '"' +
                                        (s.fill !== "none" ? ' fill="' + s.fill + '"' : ' fill="none"') +
                                        (s.strokeWidth > 0 ? ' stroke="' + s.stroke + '" stroke-width="' + s.strokeWidth + '"' : "") +
                                        "/>"
                                );
                        } else if (s.type === "circle") {
                                children.push(
                                        '  <ellipse cx="' + num(s.x + s.w / 2) + '" cy="' + num(s.y + s.h / 2) + '" rx="' + num(Math.abs(s.w / 2)) + '" ry="' + num(Math.abs(s.h / 2)) + '"' +
                                        (s.fill !== "none" ? ' fill="' + s.fill + '"' : ' fill="none"') +
                                        (s.strokeWidth > 0 ? ' stroke="' + s.stroke + '" stroke-width="' + s.strokeWidth + '"' : "") +
                                        "/>"
                                );
                        } else if (s.type === "line") {
                                children.push(
                                        '  <line x1="' + num(s.x) + '" y1="' + num(s.y) + '" x2="' + num(s.x + s.w) + '" y2="' + num(s.y + s.h) + '"' +
                                        ' stroke="' + s.stroke + '" stroke-width="' + s.strokeWidth + '"' +
                                        (s.rounded ? ' stroke-linecap="round"' : "") +
                                        "/>"
                                );
                        } else if ((s.type === "poly" || s.type === "free") && s.points && s.points.length > 1) {
                                var pts = s.points.map(function (pt) { return num(pt[0]) + "," + num(pt[1]); }).join(" ");
                                var tag = s.closed ? "polygon" : "polyline";
                                children.push(
                                        "  <" + tag + ' points="' + pts + '"' +
                                        (s.fill !== "none" && s.closed ? ' fill="' + s.fill + '"' : ' fill="none"') +
                                        (s.strokeWidth > 0 ? ' stroke="' + s.stroke + '" stroke-width="' + s.strokeWidth + '"' : "") +
                                        (s.rounded ? ' stroke-linecap="round" stroke-linejoin="round"' : "") +
                                        "/>"
                                );
                        }
                });
                var body = children.join("\n") || '  <!-- ' + t("ics empty", "Draw shapes on the grid first") + " -->";
                return [
                        "<!-- Generated by XCoder Icon Studio -->",
                        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + gridSize + " " + gridSize + '" width="' + gridSize + '" height="' + gridSize + '">',
                        body,
                        "</svg>",
                ].join("\n");
        }

        function showCode() {
                var svg = buildSvg();
                if ($code) $code.textContent = svg;
                if ($preview) {
                        $preview.replaceChildren();
                        [16, 24, 48].forEach(function (size) {
                                var chip = el("div", "ics-chip");
                                var blob = new Blob([svg], { type: "image/svg+xml" });
                                var url = URL.createObjectURL(blob);
                                var img = el("img");
                                img.width = size;
                                img.height = size;
                                img.src = url;
                                img.addEventListener("load", function () { URL.revokeObjectURL(url); });
                                chip.appendChild(img);
                                chip.appendChild(el("span", "", size + "px"));
                                $preview.appendChild(chip);
                            });
                }
                if ($status) {
                        $status.textContent = shapes.length
                                ? shapes.length + " shape(s) · viewBox 0 0 " + gridSize + " " + gridSize
                                : t("ics empty", "Draw shapes on the grid first");
                }
        }

        function copyCode() {
                if (!shapes.length && bgColor === "none") {
                        xcoder.require("toast")(t("ics empty", "Draw shapes on the grid first"), 2500);
                        return;
                }
                xcoder.require("clipboard")(buildSvg());
                xcoder.require("toast")(t("ics copied", "SVG copied to clipboard"), 2000);
        }

        function insertIntoEditor() {
                var editor = window.editorManager && window.editorManager.editor;
                if (!editor) {
                        xcoder.require("toast")(t("ics no editor", "Open a file first"), 2500);
                        return;
                }
                var svg = buildSvg();
                var range = editor.state.selection.main;
                editor.dispatch({
                        changes: { from: range.from, to: range.to, insert: svg },
                        selection: { anchor: range.from + svg.length },
                        scrollIntoView: true,
                });
                xcoder.require("toast")(t("ics inserted", "SVG inserted into the editor"), 2000);
        }

        function saveFile(openAfter) {
                var svg = buildSvg();
                var Url = xcoder.require("Url");
                var downloadManager = xcoder.require("downloadManager");
                var defaultPath = Url.join(downloadManager.defaultDownloadDir(), "icon-" + gridSize + ".svg");
                xcoder.require("prompt")(t("ics save as", "Save as"), defaultPath, "text")
                        .then(function (path) {
                                if (!path) return;
                                var fs = xcoder.require("fsOperation");
                                downloadManager.ensureDirDeep(Url.dirname(path))
                                        .then(function () {
                                                var fileFs = fs(path);
                                                return fileFs.exists().then(function (exists) {
                                                        if (exists) return fileFs.writeFile(svg);
                                                        return fs(Url.dirname(path)).createFile(Url.basename(path), svg);
                                                });
                                        })
                                        .then(function () {
                                                xcoder.require("toast")(t("ics saved", "Saved") + ": " + path, 2500);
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

        // ------------------------------------------------------- props panel

        function renderProps() {
                var props = root && root.querySelector(".ics-props");
                if (!props) return;
                props.replaceChildren();
                var d = defaultsCache;

                props.appendChild(mkColor("fill", d.fill, function (v) {
                        var s = getShape(selectedId);
                        if (s) { s.fill = v; draw(); showCode(); }
                        defaultsCache.fill = v;
                }));
                props.appendChild(mkColor("line", d.stroke, function (v) {
                        var s = getShape(selectedId);
                        if (s) { s.stroke = v; draw(); showCode(); }
                        defaultsCache.stroke = v;
                }));
                props.appendChild(mkNumber("stroke", 0, 8, d.strokeWidth, function (v) {
                        var s = getShape(selectedId);
                        if (s) { s.strokeWidth = v; draw(); showCode(); }
                        defaultsCache.strokeWidth = v;
                }));
                var sizeSel = el("select");
                sizeSel.style.cssText = "padding:4px;border-radius:6px;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.35)";
                [16, 24, 32, 48, 64].forEach(function (n) {
                        var o = el("option", "", n + "×" + n);
                        o.value = String(n);
                        sizeSel.append(o);
                });
                sizeSel.value = String(gridSize);
                sizeSel.addEventListener("change", function () {
                        gridSize = Number(sizeSel.value);
                        pushUndo();
                        resizeCanvas();
                        showCode();
                });
                props.appendChild(sizeSel);

                var bgSel = el("select");
                bgSel.style.cssText = "padding:4px;border-radius:6px;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.35)";
                [["none", "Transparent"], ["#ffffff", "White"], ["#000000", "Black"], ["#4f8cff", "Blue"], ["#22c55e", "Green"]].forEach(function (opt) {
                        var o = el("option", "", opt[1]);
                        o.value = opt[0];
                        bgSel.append(o);
                });
                bgSel.value = bgColor;
                bgSel.addEventListener("change", function () {
                        bgColor = bgSel.value;
                        pushUndo();
                        draw();
                        showCode();
                });
                props.appendChild(bgSel);

                if (selectedId) {
                        var s = getShape(selectedId);
                        if (s && (s.type === "poly" || s.type === "free")) {
                                var closeBtn = el("button", "ics-btn" + (s.closed ? " active" : ""), s.closed ? "Closed" : "Open");
                                closeBtn.type = "button";
                                closeBtn.addEventListener("click", function () {
                                        s.closed = !s.closed;
                                        renderProps();
                                        draw();
                                        showCode();
                                });
                                props.appendChild(closeBtn);
                        }
                        var del = el("button", "ics-btn", t("ics delete", "Delete"));
                        del.type = "button";
                        del.addEventListener("click", function () {
                                pushUndo();
                                shapes = shapes.filter(function (item) { return item.id !== s.id; });
                                selectedId = null;
                                renderProps();
                                draw();
                                showCode();
                        });
                        props.appendChild(del);
                }
                if (polygonPoints.length > 2) {
                        var finish = el("button", "ics-btn", t("ics finish polygon", "Finish polygon") + " (" + polygonPoints.length + ")");
                        finish.type = "button";
                        finish.addEventListener("click", function () {
                                var pts = polygonPoints.slice();
                                polygonPoints = [];
                                var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                                pts.forEach(function (pt) {
                                        if (pt[0] < minX) minX = pt[0];
                                        if (pt[1] < minY) minY = pt[1];
                                        if (pt[0] > maxX) maxX = pt[0];
                                        if (pt[1] > maxY) maxY = pt[1];
                                });
                                var shape = {
                                        id: nextId++, type: "poly", x: minX, y: minY, w: maxX - minX, h: maxY - minY,
                                        points: pts, closed: true,
                                        fill: defaultsCache.fill, stroke: defaultsCache.stroke,
                                        strokeWidth: defaultsCache.strokeWidth, rounded: true,
                                };
                                shapes.push(shape);
                                selectedId = shape.id;
                                renderProps();
                                draw();
                                showCode();
                        });
                        props.appendChild(finish);
                }
            }

        var defaultsCache = defaults();

        function mkColor(label, value, onChange) {
                var wrap = el("label");
                wrap.appendChild(el("span", "", label));
                var input = el("input");
                input.type = "color";
                input.value = value;
                input.addEventListener("input", function () { onChange(input.value); });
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
                });
                wrap.appendChild(input);
                return wrap;
        }

        // -------------------------------------------------------------- UI

        function buildRoot() {
                root = el("div", "ics-wrap");

                var toolbar = el("div", "ics-toolbar");
                TOOLS.forEach(function (pair) {
                        var name = pair[0], glyph = pair[1], label = pair[2];
                        var btn = el("button", "ics-btn" + (tool === name ? " active" : ""));
                        btn.type = "button";
                        btn.dataset.tool = name;
                        btn.appendChild(icon(glyph));
                        btn.appendChild(document.createTextNode(label));
                        btn.addEventListener("click", function () {
                                tool = name;
                                polygonPoints = [];
                                draw();
                                toolbar.querySelectorAll(".ics-btn[data-tool]").forEach(function ($b) {
                                        $b.classList.toggle("active", $b.dataset.tool === name);
                                });
                                renderProps();
                        });
                        toolbar.appendChild(btn);
                });
                var undoBtn = el("button", "ics-btn");
                undoBtn.type = "button";
                undoBtn.appendChild(icon("discard"));
                undoBtn.appendChild(document.createTextNode(t("ics undo", "Undo")));
                undoBtn.addEventListener("click", undo);
                toolbar.appendChild(undoBtn);

                var copyBtn = el("button", "ics-btn");
                copyBtn.type = "button";
                copyBtn.appendChild(icon("copy"));
                copyBtn.appendChild(document.createTextNode(t("ics copy", "Copy SVG")));
                copyBtn.addEventListener("click", copyCode);
                toolbar.appendChild(copyBtn);

                var insertBtn = el("button", "ics-btn");
                insertBtn.type = "button";
                insertBtn.appendChild(icon("arrow-circle-right"));
                insertBtn.appendChild(document.createTextNode(t("ics insert", "Insert")));
                insertBtn.addEventListener("click", insertIntoEditor);
                toolbar.appendChild(insertBtn);

                var saveBtn = el("button", "ics-btn");
                saveBtn.type = "button";
                saveBtn.appendChild(icon("save"));
                saveBtn.appendChild(document.createTextNode(t("ics save", "Save")));
                saveBtn.addEventListener("click", function () { saveFile(false); });
                toolbar.appendChild(saveBtn);

                root.appendChild(toolbar);

                var stage = el("div", "ics-stage");
                $canvas = el("canvas", "ics-canvas");
                ctx = $canvas.getContext("2d");
                stage.appendChild($canvas);
                $preview = el("div", "ics-preview");
                stage.appendChild($preview);
                root.appendChild(stage);

                $canvas.addEventListener("mousedown", onPointerDown);
                $canvas.addEventListener("mousemove", onPointerMove);
                window.addEventListener("mouseup", onPointerUp);
                $canvas.addEventListener("touchstart", onPointerDown, { passive: false });
                $canvas.addEventListener("touchmove", onPointerMove, { passive: false });
                $canvas.addEventListener("touchend", onPointerUp);
                $canvas.addEventListener("dblclick", function () {
                        if (tool === "poly" && polygonPoints.length > 2) {
                                // double tap finishes an open polygon
                                var pts = polygonPoints.slice();
                                polygonPoints = [];
                                var shape = {
                                        id: nextId++, type: "poly",
                                        x: pts[0][0], y: pts[0][1], w: 0, h: 0,
                                        points: pts, closed: false,
                                        fill: "none", stroke: defaultsCache.stroke,
                                        strokeWidth: defaultsCache.strokeWidth, rounded: true,
                                };
                                shapes.push(shape);
                                selectedId = shape.id;
                                renderProps();
                                draw();
                                showCode();
                            }
                });

                var props = el("div", "ics-props");
                root.appendChild(props);

                var outWrap = el("div", "ics-out");
                var outHead = el("div", "ics-out-head");
                outHead.appendChild(el("strong", "", "SVG"));
                var outToggle = el("button", "ics-out-toggle active");
                outToggle.type = "button";
                outToggle.appendChild(icon("chevron-down"));
                outToggle.appendChild(document.createTextNode(t("ics output", "Code & preview")));
                outToggle.addEventListener("click", function () {
                        var collapsed = outWrap.classList.toggle("collapsed");
                        outToggle.classList.toggle("active", !collapsed);
                        if (!collapsed) showCode();
                        else resizeCanvas();
                });
                outHead.appendChild(outToggle);
                var refresh = el("button", "ics-btn");
                refresh.type = "button";
                refresh.appendChild(icon("refresh"));
                refresh.appendChild(document.createTextNode(t("ics refresh", "Refresh")));
                refresh.addEventListener("click", showCode);
                outHead.appendChild(refresh);
                $status = el("span", "ics-status", "");
                outHead.appendChild($status);
                outWrap.appendChild(outHead);
                $code = el("pre");
                $code.textContent = "<!-- " + t("ics empty", "Draw shapes on the grid first") + " -->";
                outWrap.appendChild($code);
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
                var close = el("span", "icon close ics-close");
                close.setAttribute("role", "button");
                close.addEventListener("click", function () {
                        if (page) page.hide();
                });
                page = Page(strings["icon studio"] || "Icon Studio", { tail: close });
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
                requestAnimationFrame(function () {
                        resizeCanvas();
                        showCode();
                });
                return page;
        }

        xcoder.setPluginInit(PLUGIN_ID, function () {
                var strings = window.strings || {};
                var title = strings["icon studio"] || "Icon Studio";

                injectStyle();

                xcoder.addCommand({
                        name: "icon-studio:open",
                        description: "Draw icons on a grid and export clean SVG",
                        exec: function () {
                                openPage();
                                return true;
                        },
                });

                var sidebarAppsApi = xcoder.require("sidebarApps");
                if (sidebarAppsApi && typeof sidebarAppsApi.add === "function") {
                        sidebarAppsApi.add(
                                "cod:sparkle",
                                "plugin-icon-studio",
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
                        xcoder.removeCommand("icon-studio:open");
                        try { sidebarAppsApi.remove("plugin-icon-studio"); } catch (e) {}
                        window.removeEventListener("resize", onWinResize);
                        var style = document.getElementById(CSS_ID);
                        if (style) style.remove();
                        page = null;
                        root = null;
                        $canvas = null;
                        ctx = null;
                        $code = null;
                        shapes = [];
                        selectedId = null;
                        polygonPoints = [];
                });
        });
})();
