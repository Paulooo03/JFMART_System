"use strict";

document.addEventListener("DOMContentLoaded", () => {
    if (!JF.requireLogin()) return;
    const { h, badge } = UI;
    const byId = (id) => document.getElementById(id);

    const errorBox = byId("page-error");
    const sourceSelect = byId("source-select");
    const sampleButton = byId("sample-btn");
    const runButton = byId("run-btn");
    const csvButton = byId("csv-btn");
    const importButton = byId("import-btn");
    const removeButton = byId("remove-btn");
    const importFile = byId("import-file");
    const statusLine = byId("status-line");
    const emptyBox = byId("empty-box");
    const results = byId("results");
    const productSelect = byId("product-select");

    const HISTORY_SHOWN = 52; // weeks of past orders on the chart
    const MAX_FILE_BYTES = 2000000;
    let data = null;
    let request = 0; // answers to an older request are ignored
    let busy = false;

    if (UI.queryParam("source") === "REAL") sourceSelect.value = "REAL";

    function number(value, digits) {
        if (value === null || value === undefined) return "—";
        return Number(value).toLocaleString("en-US", { maximumFractionDigits: digits === undefined ? 0 : digits });
    }

    /** The Monday of the last week that has ended, as yyyy-MM-dd. */
    function lastFullWeek() {
        const d = new Date();
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7);
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }

    function updateControls() {
        const hasForecast = !!(data && data.createdAt);
        sourceSelect.disabled = busy;
        sampleButton.disabled = busy;
        runButton.disabled = busy;
        csvButton.disabled = busy || !hasForecast;
        importButton.disabled = busy;
        removeButton.disabled = busy;
        const sample = sourceSelect.value === "SAMPLE";
        sampleButton.classList.toggle("hidden", !sample);
        byId("synthetic-notice").classList.toggle("hidden", !sample);
        importButton.classList.toggle("hidden", sample);
        byId("import-help").classList.toggle("hidden", sample);
        removeButton.classList.toggle("hidden", sample || !(data && data.historyImported));
    }

    function showEmpty(title, hint) {
        results.classList.add("hidden");
        emptyBox.classList.remove("hidden");
        UI.clear(emptyBox).append(
            h("div", { class: "empty-state" }, h("p", { class: "big", text: title }), h("p", { class: "muted", text: hint }))
        );
    }

    function render() {
        updateControls();
        if (!data.createdAt) {
            statusLine.textContent = "";
            if (data.source === "REAL") showEmpty("No forecast from real orders yet", "Click Update forecast to make one from confirmed orders and imported history.");
            else if (!data.sampleDataLoaded) showEmpty("No sample data yet", "Click Load sample data, then Update forecast.");
            else showEmpty("Sample data is ready", "Click Update forecast to calculate it.");
            return;
        }

        statusLine.textContent = "Last updated " + UI.fmtDateTime(data.createdAt) + ".";
        if (data.series.length === 0) {
            showEmpty("Nothing to forecast", "There were no products with order history.");
            return;
        }
        emptyBox.classList.add("hidden");
        results.classList.remove("hidden");

        const selected = productSelect.value;
        UI.clear(productSelect).append(
            ...data.series.map((s, i) => h("option", { value: String(i), text: s.product + " (" + s.unit + ")" }))
        );
        if (selected && Number(selected) < data.series.length) productSelect.value = selected;

        renderAhead();
        renderProduct();
        renderAccuracy();
    }

    function renderAhead() {
        const withForecast = data.series.find((s) => s.forecast.length > 0);
        const weeks = withForecast ? withForecast.forecast.map((f) => f.week) : [];
        UI.clear(byId("ahead-head")).append(
            h("th", { text: "Product" }),
            h("th", { text: "Unit" }),
            ...weeks.map((w) => h("th", { class: "num", text: w })),
            h("th", { text: "Method" })
        );
        UI.clear(byId("ahead-body")).append(
            ...data.series.map((s, index) =>
                h(
                    "tr",
                    null,
                    h("td", null, h("button", { type: "button", class: "link-button", text: s.product, onclick: () => choose(index) })),
                    h("td", { text: s.unit }),
                    ...weeks.map((week) => {
                        const row = s.forecast.find((f) => f.week === week);
                        return h("td", { class: "num", text: row ? number(row.predicted) : "—" });
                    }),
                    h("td", null, methodBadge(s))
                )
            )
        );
    }

    function methodBadge(series) {
        if (series.method === "ARIMA") return badge("ARIMA", "info");
        if (series.method === "AVERAGE") return badge("4-week average", "warning");
        return badge("No history", "muted");
    }

    function choose(index) {
        productSelect.value = String(index);
        renderProduct();
        byId("chart-box").scrollIntoView({ behavior: "smooth", block: "center" });
    }

    function renderProduct() {
        const series = data.series[Number(productSelect.value) || 0];
        byId("model-line").textContent = "Model: " + series.model + (series.note ? " · " + series.note : "");
        UI.clear(byId("chart-box")).append(
            Chart.demandChart({
                history: series.history.slice(-HISTORY_SHOWN),
                forecast: series.forecast,
                unit: series.unit,
                label: "Weekly demand and forecast for " + series.product,
            })
        );
        const body = UI.clear(byId("detail-body"));
        if (series.forecast.length === 0) {
            body.append(h("tr", null, h("td", { colspan: 4, class: "muted", text: "No forecast for this product yet." })));
            return;
        }
        body.append(
            ...series.forecast.map((f) =>
                h(
                    "tr",
                    null,
                    h("td", { text: f.week }),
                    h("td", { class: "num", text: number(f.predicted, 1) }),
                    h("td", { class: "num", text: number(f.lower, 1) }),
                    h("td", { class: "num", text: number(f.upper, 1) })
                )
            )
        );
    }

    function verdict(series) {
        if (series.beatsBaseline === true) return badge("ARIMA more accurate", "success");
        if (series.beatsBaseline === false) return badge("Average as good or better", "warning");
        return badge("ARIMA not used", "muted");
    }

    function renderAccuracy() {
        const compared = data.series.filter((s) => s.beatsBaseline !== null);
        const wins = compared.filter((s) => s.beatsBaseline).length;
        const summary = compared.length
            ? "ARIMA was more accurate than a simple 4-week average for " + wins + " of " + compared.length + " products. "
            : "No product has enough history to compare ARIMA with a simple average yet. ";
        byId("accuracy-summary").textContent =
            summary +
            "Both were tested on the last " + data.testWeeks + " weeks. Error % (WAPE) is the total miss as a share of what was ordered; " +
            "MAE is the average miss per week, in the product's unit. Lower is better." +
            (data.synthetic ? " On sample data, these scores say nothing about real demand." : "");

        UI.clear(byId("accuracy-body")).append(
            ...data.series.map((s) =>
                h(
                    "tr",
                    null,
                    h("td", { text: s.product }),
                    h("td", { text: s.model }),
                    h("td", { class: "num", text: number(s.wape, 1) }),
                    h("td", { class: "num", text: number(s.baselineWape, 1) }),
                    h("td", { class: "num", text: number(s.mae, 1) }),
                    h("td", { class: "num", text: number(s.baselineMae, 1) }),
                    h("td", null, verdict(s))
                )
            )
        );
    }

    async function load() {
        const mine = ++request;
        data = null;
        updateControls();
        errorBox.textContent = "";
        statusLine.textContent = "Loading...";
        results.classList.add("hidden");
        emptyBox.classList.add("hidden");
        try {
            const answer = await JF.api.get("/admin/forecast/latest?source=" + sourceSelect.value);
            if (mine !== request) return;
            data = answer;
            render();
        } catch (error) {
            if (mine !== request) return;
            statusLine.textContent = "";
            UI.showError(errorBox, error);
        }
    }

    /** Runs slow server work with the controls locked and a message saying what is happening. */
    async function work(message, action) {
        busy = true;
        updateControls();
        errorBox.textContent = "";
        const before = statusLine.textContent;
        statusLine.textContent = message;
        try {
            await action();
        } catch (error) {
            statusLine.textContent = before;
            UI.showError(errorBox, error);
        } finally {
            busy = false;
            updateControls();
        }
    }

    sourceSelect.addEventListener("change", () => {
        productSelect.value = "";
        load();
    });
    productSelect.addEventListener("change", renderProduct);

    sampleButton.addEventListener("click", async () => {
        if (data && data.sampleDataLoaded) {
            const ok = await UI.confirmDialog({
                title: "Replace the sample data?",
                message: "The sample history is made again, ending last week. Real orders are not touched.",
                confirmText: "Replace",
            });
            if (!ok) return;
        }
        await work("Making the sample data...", async () => {
            const made = await JF.api.post("/admin/forecast/sample-data");
            UI.toast("Sample data loaded: " + made.products + " products, " + made.weeks + " weeks. Now click Update forecast.");
            data = await JF.api.get("/admin/forecast/latest?source=SAMPLE");
            render();
        });
    });

    runButton.addEventListener("click", () =>
        work("Calculating the forecast. This can take a few minutes...", async () => {
            data = await JF.api.post("/admin/forecast/run", { source: sourceSelect.value });
            render();
            UI.toast("The forecast was updated.");
        })
    );

    importButton.addEventListener("click", () => importFile.click());

    importFile.addEventListener("change", async () => {
        const file = importFile.files[0];
        importFile.value = ""; // so that choosing the same file again is noticed
        if (!file) return;
        errorBox.textContent = "";
        if (file.size > MAX_FILE_BYTES) {
            errorBox.textContent = "The file is too large. The limit is 2 MB.";
            return;
        }
        const ok = await UI.confirmDialog({
            title: "Import " + file.name + "?",
            message:
                "It replaces any history imported before. Do not include orders already made in this system, " +
                "or they are counted twice.",
            confirmText: "Import",
        });
        if (!ok) return;
        await work("Importing the history...", async () => {
            const done = await JF.api.post("/admin/forecast/import", { csv: await file.text() });
            data = await JF.api.get("/admin/forecast/latest?source=REAL");
            render();
            // Shown in the status line, which stays, because it is too much to read in a passing message
            statusLine.textContent =
                "Imported " + done.rows + " row" + (done.rows === 1 ? "" : "s") + " for " + done.products +
                " product" + (done.products === 1 ? "" : "s") + ", weeks " + done.firstWeek + " to " + done.lastWeek + "." +
                (done.lastWeek < lastFullWeek()
                    ? " The file stops before last week: later weeks count as zero unless this system has orders for them."
                    : "");
            UI.toast("History imported. Now click Update forecast.");
        });
    });

    removeButton.addEventListener("click", async () => {
        const ok = await UI.confirmDialog({
            title: "Remove the imported history?",
            message: "Everything imported from CSV files is deleted. Orders are not touched.",
            confirmText: "Remove",
            danger: true,
        });
        if (!ok) return;
        await work("Removing the imported history...", async () => {
            await JF.api.del("/admin/forecast/import");
            data = await JF.api.get("/admin/forecast/latest?source=REAL");
            render();
            UI.toast("The imported history was removed. Click Update forecast to recalculate.");
        });
    });

    csvButton.addEventListener("click", () =>
        work(statusLine.textContent, async () => {
            await JF.download("/admin/forecast/export?source=" + sourceSelect.value, "demand-forecast.csv");
            UI.toast("The CSV file was downloaded.");
        })
    );

    load();
});
