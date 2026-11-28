"use strict";

/**
 * A small line chart of weekly demand: past orders, the forecast and its likely range.
 * Drawn as SVG built element by element, so product names are only ever text. No outside library:
 * the server's content security policy allows this site's own files only.
 */
(function (global) {
    const SVG = "http://www.w3.org/2000/svg";
    const WIDTH = 900;
    const HEIGHT = 340;
    const LEFT = 56;
    const RIGHT = 16;
    const TOP = 24;
    const BOTTOM = 36;

    function el(tag, attributes, text) {
        const node = document.createElementNS(SVG, tag);
        for (const [key, value] of Object.entries(attributes || {})) node.setAttribute(key, value);
        if (text !== undefined) node.textContent = text;
        return node;
    }

    /** A round step such as 1, 2, 5, 10, 20, 50, giving about four grid lines. */
    function niceStep(max) {
        const rough = max / 4;
        const power = Math.pow(10, Math.floor(Math.log10(rough)));
        const unit = [1, 2, 5, 10].find((u) => u * power >= rough);
        return unit * power;
    }

    function number(value) {
        return Number(value).toLocaleString("en-US", { maximumFractionDigits: 1 });
    }

    /**
     * history: [{week, quantity}], forecast: [{week, predicted, lower, upper}], both oldest first.
     */
    function demandChart({ history, forecast, unit, label }) {
        const past = history.map((h) => ({ week: h.week, value: Number(h.quantity) }));
        const ahead = forecast.map((f) => ({
            week: f.week, value: Number(f.predicted), lower: Number(f.lower), upper: Number(f.upper), isForecast: true,
        }));
        const points = past.concat(ahead);

        const svg = el("svg", { viewBox: "0 0 " + WIDTH + " " + HEIGHT, class: "chart", role: "img", tabindex: "0", "aria-label": label });
        if (points.length === 0) return svg;

        const highest = Math.max(1, ...past.map((p) => p.value), ...ahead.map((p) => p.upper));
        const step = niceStep(highest);
        const top = Math.ceil(highest / step) * step;
        const plotWidth = WIDTH - LEFT - RIGHT;
        const plotHeight = HEIGHT - TOP - BOTTOM;
        const x = (i) => LEFT + (points.length === 1 ? plotWidth / 2 : (i * plotWidth) / (points.length - 1));
        const y = (v) => TOP + plotHeight - (v / top) * plotHeight;
        const line = (list) => list.map(([i, v]) => x(i).toFixed(1) + "," + y(v).toFixed(1)).join(" ");

        // Grid and quantity axis
        const ticks = Math.round(top / step);
        for (let t = 0; t <= ticks; t++) {
            const value = t * step;
            svg.append(el("line", { x1: LEFT, x2: WIDTH - RIGHT, y1: y(value), y2: y(value), class: "chart-grid" }));
            svg.append(el("text", { x: LEFT - 8, y: y(value) + 4, "text-anchor": "end", class: "chart-axis" }, number(value)));
        }
        svg.append(el("text", { x: 4, y: 12, class: "chart-axis" }, unit));

        // Week labels, about six across
        const every = Math.max(1, Math.ceil(points.length / 6));
        for (let i = 0; i < points.length; i += every) {
            const anchor = i === 0 ? "start" : "middle";
            svg.append(el("text", { x: x(i), y: HEIGHT - 12, "text-anchor": anchor, class: "chart-axis" }, points[i].week));
        }

        // Likely range behind the forecast line
        if (ahead.length > 0) {
            const start = past.length;
            const upper = ahead.map((p, i) => [start + i, p.upper]);
            const lower = ahead.map((p, i) => [start + i, p.lower]).reverse();
            svg.append(el("polygon", { points: line(upper.concat(lower)), class: "chart-range" }));
            if (past.length > 0) {
                const divider = (x(start - 1) + x(start)) / 2;
                svg.append(el("line", { x1: divider, x2: divider, y1: TOP, y2: TOP + plotHeight, class: "chart-divider" }));
            }
        }

        if (past.length > 0) svg.append(el("polyline", { points: line(past.map((p, i) => [i, p.value])), class: "chart-past" }));
        if (ahead.length > 0) {
            const joined = ahead.map((p, i) => [past.length + i, p.value]);
            // Start the dashed line at the last real week so the two read as one story
            if (past.length > 0) joined.unshift([past.length - 1, past[past.length - 1].value]);
            svg.append(el("polyline", { points: line(joined), class: "chart-forecast" }));
            ahead.forEach((p, i) => svg.append(el("circle", { cx: x(past.length + i), cy: y(p.value), r: 4, class: "chart-dot" })));
        }

        addReadout(svg, points, x, y, unit, plotHeight);
        return svg;
    }

    /** Pointing at the chart (or using the arrow keys) shows the figures for one week. */
    function addReadout(svg, points, x, y, unit, plotHeight) {
        const guide = el("line", { y1: TOP, y2: TOP + plotHeight, class: "chart-guide" });
        const marker = el("circle", { r: 5, class: "chart-marker" });
        const box = el("rect", { width: 230, height: 62, rx: 8, class: "chart-tip" });
        const lines = [0, 1, 2].map((i) => el("text", { class: i === 1 ? "chart-tip-value" : "chart-tip-text" }));
        const layer = el("g", { class: "chart-readout hidden" });
        layer.append(guide, marker, box, ...lines);
        svg.append(layer);

        let current = points.length - 1;
        function show(index) {
            current = Math.max(0, Math.min(points.length - 1, index));
            const p = points[current];
            const px = x(current);
            guide.setAttribute("x1", px);
            guide.setAttribute("x2", px);
            marker.setAttribute("cx", px);
            marker.setAttribute("cy", y(p.value));
            marker.setAttribute("class", "chart-marker" + (p.isForecast ? " forecast" : ""));
            const boxX = px + 250 > WIDTH ? px - 240 : px + 10;
            box.setAttribute("x", boxX);
            box.setAttribute("y", TOP);
            const texts = [
                "Week of " + p.week,
                (p.isForecast ? "Forecast: " : "Ordered: ") + number(p.value) + " " + unit,
                p.isForecast ? "Likely " + number(p.lower) + " to " + number(p.upper) : "",
            ];
            lines.forEach((node, i) => {
                node.setAttribute("x", boxX + 10);
                node.setAttribute("y", TOP + 18 + i * 17);
                node.textContent = texts[i];
            });
            layer.setAttribute("class", "chart-readout");
        }
        const hide = () => layer.setAttribute("class", "chart-readout hidden");

        svg.addEventListener("pointermove", (event) => {
            const bounds = svg.getBoundingClientRect();
            const px = ((event.clientX - bounds.left) / bounds.width) * WIDTH;
            const fraction = (px - LEFT) / (WIDTH - LEFT - RIGHT);
            show(Math.round(fraction * (points.length - 1)));
        });
        svg.addEventListener("pointerleave", hide);
        svg.addEventListener("focus", () => show(current));
        svg.addEventListener("blur", hide);
        svg.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            show(current + (event.key === "ArrowLeft" ? -1 : 1));
        });
    }

    global.Chart = { demandChart };
})(window);
