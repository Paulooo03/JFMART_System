# JF MiniMart System

Ordering and delivery system for Joyce Felice MiniMart (formerly LDL Grocery). Hospitals order products, the courier delivers them, the client confirms receipt by scanning a QR code, and invoices are tracked with 30-day payment terms. The requirements are in `CPECAPS.txt` and the screen map is in `docs/screen-map.md`.

| Part | Folder | Stack |
|---|---|---|
| Android app (client + courier) | `app/` | Kotlin, Jetpack Compose |
| Server | `backend/` | Spring Boot, Kotlin, MariaDB/MySQL |
| Admin website | `admin-web/` | HTML, CSS and JavaScript, served by the server |
| Demand forecasting | `forecasting/` | Python (ARIMA), run by the server |

The admin works in a web browser: with the server running, open <http://localhost:8080> and sign in as `admin`. See [The admin website](#the-admin-website).

## What you need

- **Android Studio** (latest stable) with an emulator (Device Manager > Create Device, a recent Pixel is fine).
- **MySQL or MariaDB.** XAMPP works: install it and use its MySQL.
- **Git.**
- **Python 3.12 or newer**, for the demand forecast on the admin website.
- No separate JDK is needed. Android Studio ships one at `C:\Program Files\Android\Android Studio\jbr`.

## 1. Get the code

```powershell
git clone https://github.com/Paulooo03/JFMART_System.git
cd JFMART_System
```

The admin website and the forecast are on the branch `forecasting` until it is merged into `main`. If they are not in `main` yet, switch to it:

```powershell
git checkout forecasting
```

Open the **project root** in Android Studio. It builds the app. Wait for the Gradle sync to finish.

The server is a separate Gradle build in `backend/`. You run it from a terminal, so you do not need to open it in the IDE.

## 2. Set up this computer (once)

1. Start MySQL (XAMPP Control Panel > Start next to MySQL).
2. In File Explorer, open the project folder and double-click **`setup.bat`**.
3. Answer its questions: choose passwords for the `admin` and `courier` accounts (only asked if they do not exist yet).

It creates the database and its user if they are missing, and saves the server's settings in `backend/config/application.properties`. If the database user already exists (you set it up by hand earlier), it asks for that password once. It also offers to set up forecasting if Python is installed. It never deletes data.

The settings file holds passwords. Git ignores it; **do not share or upload it**. Each person runs `setup.bat` on their own computer.

## 3. Run the server

Start MySQL, then double-click **`start-server.bat`** and keep its window open. Nothing needs to be typed.

- It is ready when you see `Started JfMartApplicationKt`. The progress bar staying at about 85% is normal.
- If an emulator is already running, the script connects it to the server.
- To stop the server, press Ctrl+C or close the window.
- Changing a password in the settings file does not change an `admin` or `courier` account that already exists.

## Setting up by hand (only if the scripts do not work)

Create the database once:

```powershell
C:\xampp\mysql\bin\mysql.exe -u root
```
```sql
CREATE DATABASE jf_mart_db CHARACTER SET utf8mb4;
CREATE USER 'jfmart_app_user'@'localhost' IDENTIFIED BY '<choose-a-db-password>';
GRANT ALL PRIVILEGES ON jf_mart_db.* TO 'jfmart_app_user'@'localhost';
FLUSH PRIVILEGES;
```

The tables are created automatically when the server starts (Flyway migrations in `backend/src/main/resources/db/migration`).

Then run the server from one PowerShell window and keep it open. These variables only last for that window.

```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:DB_PASSWORD = "<the-db-password-from-step-2>"
$env:ADMIN_PASSWORD = "<choose-an-admin-password>"
$env:COURIER_PASSWORD = "<choose-a-courier-password>"
$env:JWT_SECRET = -join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})
cd backend
.\gradlew.bat bootRun
```

- It is ready when you see `Started JfMartApplicationKt`. The progress bar staying at about 85% is normal.
- The admin and courier accounts (`admin` and `courier`) are created on the first start from the two passwords above. Changing the variables later does not change those passwords.
- A new `JWT_SECRET` on every start signs everyone out, which is fine for development.

### Set up forecasting by hand

`setup.bat` does this for you. To do it yourself, from the project root:

```powershell
cd forecasting
```

```powershell
python -m venv .venv
```

```powershell
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

To check it, run the tests (they take a minute or so):

```powershell
.venv\Scripts\python.exe -m unittest -v
```

The server finds this folder by itself when started from `backend/`. Only if you keep it elsewhere, set `$env:FORECAST_DIR` (the folder) or `$env:FORECAST_PYTHON` (the full path of `python.exe`) before `bootRun`. Everything else in the system works without Python.

## 4. Run the app

1. Start an emulator and wait for the home screen.
2. Let the emulator reach the server running on your PC:
   ```powershell
   & "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" reverse tcp:8080 tcp:8080
   ```
   Run this again every time the emulator restarts.
3. Create the file `C:\Users\<you>\.gradle\gradle.properties` (not the one in the project) with:
   ```
   jfmartApiUrl=http://localhost:8080/
   ```
   Then **Sync Project with Gradle Files**. Without this line the app uses `http://10.0.2.2:8080/`, which works on some setups.
4. Press **Run**.

**Using a real phone instead:** put your PC's Wi-Fi address in that file (`jfmartApiUrl=http://192.168.1.50:8080/`), keep the phone on the same Wi-Fi, and allow Java through Windows Firewall on private networks.

## 5. Try the whole flow

1. In the app, **Create an account** as a client (a new hospital). It says the account is pending.
2. Sign in to the admin website and approve it under **Clients**, then sign in on the phone.
3. Order products, or request an item that is not listed.
4. On the admin website, open the order under **Orders**, price any requested items, confirm it, and schedule a delivery.
5. Sign in as `courier`: start preparing, mark out for delivery, show the QR code.
6. Sign in as the client again: open the order and scan the QR code (or use "Type the code instead").
7. The order becomes Delivered and an invoice appears under Account > Statement.

## The admin website

Start the server (step 3), then open <http://localhost:8080> in a browser. Sign in with the username `admin` and the admin password you chose during setup. The pages are in `admin-web/` and the server copies them in when it starts, so **restart the server after changing anything in that folder**.

| Page | What the admin does there |
|---|---|
| Dashboard | See what needs attention: clients waiting for approval, new orders, confirmed orders without a delivery date, overdue balances |
| Clients | Approve or reject sign-ups, add or edit clients, enable or disable accounts, see balances and payment deadlines |
| Products | Add products, change prices, hide products from clients |
| Orders | Review an order: price requested items, change quantities, remove items, confirm or cancel, and schedule the delivery |
| Deliveries | See all deliveries, give waiting orders a delivery date, reschedule |
| Invoices & payments | Enter the sales invoice number, record payments, filter by client, status or overdue |
| Records | Pick a client to see their order history, invoices and payments, and download everything as an Excel file |
| Forecast (**Open forecast** on the dashboard) | See the demand expected in the next four weeks, how accurate it is, import past sales, download a CSV |

### Check that the admin site works

With the server running and an emulator set up (step 4), go through this once:

1. Sign in at <http://localhost:8080> with a wrong password (you should get an error), then with the right one.
2. **Clients:** add a client from the site. Then sign up another client in the app and approve it on the site.
3. **Products:** add a product and change its price. It shows in the app's catalog after a refresh.
4. As an approved client, order something and request an unlisted item. On **Orders**, open the order, price the requested item and confirm it.
5. Schedule the delivery (**Orders** or **Deliveries**). Sign in as `courier` in the app and finish the delivery with the QR code.
6. **Invoices:** set the sales invoice number and record a payment. A payment above the balance should be refused.
7. **Records:** pick the client and download the Excel file.
8. Sign up a client named `<b>test</b>`. The site must show it exactly as typed, not in bold.

### Check that the forecast works

1. On the dashboard, click **Open forecast**. With **Sample data** selected, click **Load sample data**, then **Update forecast**. The page shows a table, a chart and the accuracy of each product, and says the data is synthetic.
2. Click **Download CSV**.
3. Switch to **Real orders**, click **Import history** and choose `forecasting/example-history.csv`. Click **Update forecast**. The two "Test Import" products use ARIMA.
4. Click **Remove imported history**, so the test products do not stay in the real forecast.

The sample data is invented. How the forecast works, the import file format and its limitations are in [docs/forecasting.md](docs/forecasting.md).

Notes:
- The admin site only talks to the server's `/api` addresses, and the login token is kept for the browser tab only.
- Text that clients type (hospital names, item names, notes) is always shown as plain text.
- A client can only be approved or added by the admin; clients cannot sign themselves in until then.

## Troubleshooting

| Problem | Fix |
|---|---|
| Admin site shows no data or sends you back to the login page | The token expired (it lasts 12 hours) or the server was restarted. Sign in again. If pages look old after you edited `admin-web/`, restart the server and press Ctrl+F5. |
| Admin login says the password is wrong | The admin account was created on your first start and later changes to the saved password (or `ADMIN_PASSWORD`) are ignored. To reset it on your own machine: in the MySQL prompt run `USE jf_mart_db; DELETE FROM users WHERE role = 'ROLE_ADMIN';`, run `setup.bat`, answer `y` and choose the new password, then start the server and it creates the account again. Do the same with `ROLE_DELIVERY` for the courier. |
| Admin site looks unstyled or cramped after pulling changes | Restart the server, then press Ctrl+F5 in the browser. |
| App says "Can't reach the server" | Is the server running? Run the `adb reverse` command again. Check `jfmartApiUrl`. In Logcat, search `JFMartApi` for the exact cause. |
| `bootRun` says "JAVA_HOME is not set" | Set `$env:JAVA_HOME` in the same window. |
| `Task 'bootRun' not found` | You are in the project root. Run `cd backend` first. |
| Server fails with "Connection refused" | MySQL is not running. Start it in XAMPP. |
| Server fails with "Access denied for user" | The saved password (or `DB_PASSWORD`) does not match the database user's password. Run `setup.bat` again and answer `y` to replace the settings. |
| The database user's password is forgotten | In the MySQL prompt run `ALTER USER 'jfmart_app_user'@'localhost' IDENTIFIED BY '<new-password>';`, then run `setup.bat` and type the new one. |
| `setup.bat` or `start-server.bat` closes or shows an error | Read the red message. Windows may warn about a downloaded script: check it came from this project before allowing it. |
| XAMPP MySQL errors about "Aria" or crashed tables | Stop MySQL, then repair the system tables with `aria_chk -r` and `myisamchk -r` in `C:\xampp\mysql\data\mysql`. Back up `data` first. |
| "Forecasting is not set up on the server" | Run `setup.bat`, or do the forecasting setup by hand. Start the server from `backend/`, or check `FORECAST_DIR` and `FORECAST_PYTHON`. |
| "The forecast script failed" | The server window shows the reason. A missing module means `pip install -r requirements.txt` was not run inside `forecasting/.venv`. |
| "The forecast took too long and was stopped" | A run is limited to 3 minutes. Close other heavy programs and try again. |
| The real forecast is near zero | Weeks without orders count as zero. Check that imported history reaches the day you started using the system. |
| Emulator freezes or the app will not install | Device Manager > Cold Boot Now, or Wipe Data. |

Plain HTTP is allowed in debug builds only. A release build needs the server behind HTTPS.
