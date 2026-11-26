"use strict";

document.addEventListener("DOMContentLoaded", async () => {
    if (!JF.requireLogin()) return;
    document.getElementById("logout-btn").addEventListener("click", JF.logout);

    const summaryBox = document.getElementById("summary");
    const errorBox = document.getElementById("page-error");
    const { h, money } = UI;

    function card(href, value, label, alert) {
        return h("a", { class: "card-stat" + (alert ? " alert" : ""), href }, h("div", { class: "value", text: value }), h("div", { class: "label", text: label }));
    }

    showForecast();

    /**
     * Prefers a forecast from real orders once ARIMA has had enough of them; until then the sample
     * one, clearly marked, and otherwise whatever there is.
     */
    async function showForecast() {
        const box = document.getElementById("forecast-box");
        const link = document.getElementById("forecast-link");
        const empty = (title, hint) =>
            UI.clear(box).append(h("div", { class: "empty-state" }, h("p", { class: "big", text: title }), h("p", { class: "muted", text: hint })));
        try {
            const [real, sample] = await Promise.all([
                JF.api.get("/admin/forecast/latest?source=REAL"),
                JF.api.get("/admin/forecast/latest?source=SAMPLE"),
            ]);
            const chosen = real.series.some((s) => s.method === "ARIMA") ? real : sample.createdAt ? sample : real.createdAt ? real : null;
            if (!chosen) {
                empty("No forecast data available", "Open the forecast page to make one.");
                return;
            }
            link.href = "forecast.html?source=" + chosen.source;

            // The first forecast week that has not started yet
            const rows = chosen.series
                .map((s) => ({ series: s, next: s.forecast.find((f) => f.week > UI.today()) }))
                .filter((r) => r.next)
                .sort((a, b) => Number(b.next.predicted) - Number(a.next.predicted))
                .slice(0, 5);
            if (rows.length === 0) {
                empty("The forecast is out of date", "Open the forecast page and update it.");
                return;
            }

            UI.clear(box).append(
                h("p", { class: "section-title" }, "Highest expected demand, week of " + rows[0].next.week + " ",
                    chosen.synthetic ? UI.badge("Sample data", "warning") : UI.badge("Real orders", "info")),
                ...rows.map((r) => {
                    const recent = r.series.history.slice(-4);
                    const average = recent.reduce((sum, w) => sum + Number(w.quantity), 0) / (recent.length || 1);
                    const change = average > 0 ? Math.round((Number(r.next.predicted) / average - 1) * 100) : null;
                    return h(
                        "div",
                        { class: "forecast-row" },
                        h("span", { class: "name", text: r.series.product }),
                        h("strong", { text: Math.round(Number(r.next.predicted)).toLocaleString("en-US") + " " + r.series.unit }),
                        h("span", { class: "muted", text: change === null ? "" : (change > 0 ? "+" : "") + change + "% vs last 4 weeks" })
                    );
                })
            );
        } catch (error) {
            empty("The forecast could not be loaded", error.message);
        }
    }

    try {
        const s = await JF.api.get("/admin/dashboard");
        summaryBox.append(
            card("clients.html", s.pendingApprovals, "Clients waiting for approval", s.pendingApprovals > 0),
            card("orders.html?status=PENDING", s.pendingOrders, "New orders to review", s.pendingOrders > 0),
            card("orders.html?status=CONFIRMED", s.awaitingDelivery, "Confirmed, need a delivery date", s.awaitingDelivery > 0),
            card("deliveries.html", s.deliveriesToday, "Deliveries scheduled today", false),
            card("invoices.html?overdue=true", money(s.overdueBalance), "Overdue (" + s.overdueClients + " client" + (s.overdueClients === 1 ? "" : "s") + ")", s.overdueClients > 0),
            card("invoices.html", money(s.totalOutstanding), "Total outstanding", false)
        );
    } catch (error) {
        UI.showError(errorBox, error);
    }
});
