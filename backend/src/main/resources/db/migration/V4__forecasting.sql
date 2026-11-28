-- Product-demand forecasting. These tables only add to the schema; no existing table changes.

-- Weekly demand that does not come from orders: invented sample data, and history imported later.
-- Real orders are read from orders/order_items when a forecast runs, so they are not copied here.
CREATE TABLE demand_history (
  id           BIGINT        NOT NULL AUTO_INCREMENT,
  product_name VARCHAR(256)  NOT NULL,
  unit         VARCHAR(64)   NOT NULL,
  week_start   DATE          NOT NULL,
  quantity     DECIMAL(15,2) NOT NULL,
  source       VARCHAR(16)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_demand_week (product_name, unit, week_start, source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The latest forecast for each source (SAMPLE or REAL).
CREATE TABLE forecast_runs (
  id         BIGINT      NOT NULL AUTO_INCREMENT,
  source     VARCHAR(16) NOT NULL,
  created_at DATETIME    NOT NULL,
  as_of      DATE        NOT NULL,
  test_weeks INT         NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE forecast_series (
  id            BIGINT        NOT NULL AUTO_INCREMENT,
  run_id        BIGINT        NOT NULL,
  product_name  VARCHAR(256)  NOT NULL,
  unit          VARCHAR(64)   NOT NULL,
  method        VARCHAR(16)   NOT NULL,
  model         VARCHAR(64)   NOT NULL,
  note          VARCHAR(512)  NULL,
  mae           DECIMAL(15,2) NULL,
  wape          DECIMAL(15,2) NULL,
  baseline_mae  DECIMAL(15,2) NULL,
  baseline_wape DECIMAL(15,2) NULL,
  history_json  LONGTEXT      NOT NULL,
  forecast_json LONGTEXT      NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_forecast_series_run FOREIGN KEY (run_id) REFERENCES forecast_runs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
