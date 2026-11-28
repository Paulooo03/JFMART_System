"use strict";

document.addEventListener("DOMContentLoaded", () => {
    if (!JF.requireLogin()) return;
    const { h, money } = UI;
    const byId = (id) => document.getElementById(id);
    const SVG = "http://www.w3.org/2000/svg";
    const ROWS = 5;

    byId("today-date").textContent = new Date().toLocaleDateString("en-PH", {
        weekday: "long", day: "numeric", month: "long", year: "numeric",
    });

    function svg(tag, attributes, ...children) {
        const node = document.createElementNS(SVG, tag);
        for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
        node.append(...children);
        return node;
    }

    const plural = (count, one, many) => count + " " + (count === 1 ? one : many);

    function show(id, ...content) {
        UI.clear(byId(id)).append(...content);
    }

    function empty(title, hint) {
        return h("p", { class: "empty" }, h("strong", { text: title }), hint);
    }

    // Each part of the page loads by itself, so one failure does not blank the others
    showRoute();
    showMoney();
    showDeliveries();
    showForecast();

    // ---- the route ----

    async function showRoute() {
        try {
            const s = await JF.api.get("/admin/dashboard");
            const stop = (id, figure, state) => {
                const item = byId(id);
                item.querySelector(".figure").textContent = figure;
                if (state) item.classList.add(state);
                return item;
            };
            stop("stop-review", s.pendingOrders, s.pendingOrders > 0 && "busy");
            stop("stop-schedule", s.awaitingDelivery, s.awaitingDelivery > 0 && "busy");
            stop("stop-deliver", s.deliveriesToday, s.deliveriesToday > 0 && "busy");

            const overdue = Number(s.overdueBalance) > 0;
            const collect = stop("stop-collect", money(s.totalOutstanding), overdue ? "late" : Number(s.totalOutstanding) > 0 && "busy");
            if (overdue) {
                collect.querySelector(".detail").textContent =
                    money(s.overdueBalance) + " overdue from " + plural(s.overdueClients, "client", "clients");
                collect.querySelector("a").href = "invoices.html?overdue=true";
            }

            const waiting = s.pendingOrders + s.awaitingDelivery + s.deliveriesToday;
            byId("route-note").textContent = waiting ? "Choose a stop to work on it." : "No order is waiting right now.";

            if (s.pendingApprovals > 0) {
                byId("approvals-text").textContent =
                    plural(s.pendingApprovals, "client is", "clients are") + " waiting for approval before they can order.";
                byId("approvals").classList.remove("hidden");
            }
        } catch (error) {
            UI.showError(byId("page-error"), error);
        }
    }

    // ---- who owes money ----

    async function showMoney() {
        try {
            const clients = await JF.api.get("/admin/clients");
            const owing = clients
                .filter((c) => Number(c.outstandingBalance) > 0)
                .sort((a, b) => Number(b.overdueBalance) - Number(a.overdueBalance) || Number(b.outstandingBalance) - Number(a.outstandingBalance));
            if (owing.length === 0) {
                show("money-box", empty("Nobody owes anything.", "Balances appear here after a delivery is confirmed."));
                return;
            }
            const total = owing.reduce((sum, c) => sum + Number(c.outstandingBalance), 0);
            const overdue = owing.reduce((sum, c) => sum + Number(c.overdueBalance), 0);

            const bar = svg(
                "svg",
                { viewBox: "0 0 100 12", preserveAspectRatio: "none", "aria-hidden": "true" },
                svg("rect", { class: "not-due", width: 100, height: 12 }),
                svg("rect", { class: "over", width: (overdue / total) * 100, height: 12 })
            );
            const split = h(
                "div",
                { class: "split" },
                bar,
                h(
                    "p",
                    { class: "split-key" },
                    h("span", { class: overdue > 0 ? "over-text" : null, text: money(overdue) + " overdue" }),
                    h("span", { text: money(total - overdue) + " not yet due" })
                )
            );

            const table = h(
                "table",
                null,
                h("thead", null, h("tr", null,
                    h("th", { text: "Client" }),
                    h("th", { class: "num", text: "Overdue" }),
                    h("th", { class: "num", text: "Total owed" }))),
                h("tbody", null, owing.slice(0, ROWS).map(moneyRow))
            );
            const rest = owing.length - ROWS;
            show("money-box", split, table,
                rest > 0 ? h("p", { class: "more" }, plural(rest, "more client owes", "more clients owe") + " money. ",
                    h("a", { href: "invoices.html", text: "View all invoices" })) : "");
        } catch (error) {
            show("money-box", empty("Balances could not be loaded.", error.message));
        }
    }

    function moneyRow(client) {
        let due = "";
        let late = false;
        if (client.nextDueDate) {
            const days = UI.daysUntil(client.nextDueDate);
            late = days < 0;
            if (late) due = "Oldest bill is " + plural(-days, "day", "days") + " late";
            else if (days === 0) due = "Payment due today";
            else due = "Next payment in " + plural(days, "day", "days");
        }
        return h(
            "tr",
            null,
            h("td", null,
                h("span", { class: "name", text: client.hospitalName }),
                h("span", { class: "sub" + (late ? " over-text" : ""), text: due })),
            Number(client.overdueBalance) > 0
                ? h("td", { class: "num over-text", text: money(client.overdueBalance) })
                : h("td", { class: "num", text: "None" }),
            h("td", { class: "num", text: money(client.outstandingBalance) })
        );
    }

    // ---- today's deliveries ----

    async function showDeliveries() {
        try {
            const deliveries = await JF.api.get("/admin/deliveries?date=" + UI.today());
            if (deliveries.length === 0) {
                show("deliveries-box", empty("No deliveries today.", "Confirmed orders get their date on the Deliveries page."));
                return;
            }
            show(
                "deliveries-box",
                h(
                    "table",
                    null,
                    h("thead", null, h("tr", null, h("th", { text: "Deliver to" }), h("th", { class: "num", text: "Status" }))),
                    h("tbody", null, deliveries.map((d) =>
                        h("tr", null,
                            h("td", null,
                                h("span", { class: "name", text: d.clientName || "Unknown client" }),
                                h("span", { class: "sub", text: d.deliveryLocation }),
                                h("span", { class: "sub", text: "Order " + d.referenceNumber })),
                            h("td", { class: "num" }, UI.statusBadge(d.status)))))
                )
            );
        } catch (error) {
            show("deliveries-box", empty("Deliveries could not be loaded.", error.message));
        }
    }

    // ---- forecast ----

    /** The last eight weeks ordered (solid) followed by the forecast (dashed), each on its own scale. */
    function spark(series) {
        const past = series.history.slice(-8).map((w) => Number(w.quantity));
        const ahead = series.forecast.map((f) => Number(f.predicted));
        const all = past.concat(ahead);
        const low = Math.min(...all);
        const range = Math.max(...all) - low || 1;
        const points = all.map((v, i) => [4 + (i * 172) / Math.max(1, all.length - 1), 32 - ((v - low) / range) * 28]);
        const line = (list) => list.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
        const last = points[points.length - 1];
        return svg(
            "svg",
            { class: "spark", viewBox: "0 0 180 36", "aria-hidden": "true" },
            svg("polyline", { class: "past", points: line(points.slice(0, past.length)) }),
            svg("polyline", { class: "ahead", points: line(points.slice(Math.max(0, past.length - 1))) }),
            svg("circle", { cx: last[0], cy: last[1], r: 3 })
        );
    }

    /**
     * Prefers a forecast from real orders once ARIMA has had enough of them; until then the sample
     * one, clearly marked, and otherwise whatever there is.
     */
    async function showForecast() {
        try {
            const [real, sample] = await Promise.all([
                JF.api.get("/admin/forecast/latest?source=REAL"),
                JF.api.get("/admin/forecast/latest?source=SAMPLE"),
            ]);
            const chosen = real.series.some((s) => s.method === "ARIMA") ? real : sample.createdAt ? sample : real.createdAt ? real : null;
            if (!chosen) {
                show("forecast-box", empty("No forecast yet.", "Open the forecast page to make one."));
                return;
            }
            byId("forecast-link").href = "forecast.html?source=" + chosen.source;

            // The first forecast week that has not started yet
            const rows = chosen.series
                .map((s) => ({ series: s, next: s.forecast.find((f) => f.week > UI.today()) }))
                .filter((r) => r.next)
                .sort((a, b) => Number(b.next.predicted) - Number(a.next.predicted))
                .slice(0, ROWS);
            if (rows.length === 0) {
                show("forecast-box", empty("The forecast is out of date.", "Open the forecast page and update it."));
                return;
            }

            byId("forecast-caption").replaceChildren(
                "Largest expected orders, week of " + rows[0].next.week + " ",
                chosen.synthetic ? UI.badge("Sample data", "warning") : UI.badge("Real orders", "info")
            );
            show("forecast-box", h("ul", { class: "demand" }, rows.map((r) => {
                const recent = r.series.history.slice(-4);
                const average = recent.reduce((sum, w) => sum + Number(w.quantity), 0) / (recent.length || 1);
                const change = average > 0 ? Math.round((Number(r.next.predicted) / average - 1) * 100) : null;
                let compared = "";
                if (change === 0) compared = "Same as the last 4 weeks";
                else if (change !== null) compared = Math.abs(change) + "% " + (change > 0 ? "above" : "below") + " the last 4 weeks";
                return h(
                    "li",
                    null,
                    h("span", { class: "name", text: r.series.product }),
                    spark(r.series),
                    h("span", { class: "quantity", text: Math.round(Number(r.next.predicted)).toLocaleString("en-US") + " " + r.series.unit }),
                    h("span", { class: "change", text: compared })
                );
            })));
        } catch (error) {
            show("forecast-box", empty("The forecast could not be loaded.", error.message));
        }
    }
});
