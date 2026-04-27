# Class Observation Web (No Google Apps Script)

這個版本是**完整網頁**，不依賴 Google Apps Script / Google Sheet。

- 前台操作頁：`/`（老師點座位、選標籤、寫紀錄）
- 後台資料輸入頁：`/admin.html`（一次匯入班級、學生、座位、標籤）
- 後端：Node.js + Express
- 資料庫：SQLite（`data/app.db`）

## 本機啟動

```bash
npm install
npm start
# 開啟 http://localhost:3000
```

## 部署方式（GitHub + 雲端）

> GitHub Pages 只能放靜態檔，無法直接跑這個後端 API。
> 建議：程式碼放 GitHub，再部署到 Render / Railway / Fly.io。

### Render 範例

1. 將 repo push 到 GitHub。
2. 在 Render 建立 Web Service，連接此 repo。
3. Build Command: `npm install`
4. Start Command: `npm start`
5. 設定環境變數：`ADMIN_KEY=你自己的密鑰`

## API

- `GET /api/config`：取班級、學生、標籤、座位圖。
- `GET /api/records?class_id=...&class_date=YYYY-MM-DD&lesson=...`
- `POST /api/records`
- `POST /api/admin/seed`

