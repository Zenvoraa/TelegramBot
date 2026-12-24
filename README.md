# 🚀 ربات فروش و مدیریت سرویس X-UI (Multi-Panel & Multi-Inbound VPN Bot)

یک سیستم کامل، حرفه‌ای و هوشمند برای فروش و مدیریت سرویس‌های **X-UI (نسخه 3.6.0)** از داخل تلگرام با پشتیبانی از چندین پنل، چند Inbound برای هر محصول، ایجاد چند کانفیگ همزمان برای یک سفارش، لینک سابسکریپشن یکپارچه، تولید QR Code و مدیریت جامع فاکتورها و پرداخت‌ها.

این پروژه کاملاً با **Node.js و JavaScript (بدون TypeScript)** طراحی شده است.

## 📥 دریافت سورس پروژه\n\n- [دانلود مستقیم ZIP آخرین نسخه از شاخه main](https://github.com/Zenvoraa/TelegramBot/archive/refs/heads/main.zip)\n- [مشاهده فایل‌های پروژه در GitHub](https://github.com/Zenvoraa/TelegramBot)\n\n## 🚀 نصب سریع (Quick Installation)

برای نصب خودکار ربات روی سرور Ubuntu، کافی است دستور زیر را در ترمینال VPS اجرا کنید:

```bash
sudo apt-get update && sudo apt-get install -y git && git clone https://github.com/Zenvoraa/TelegramBot.git && cd TelegramBot && bash install.sh
```

### ⚙️ نصب خودکار شامل موارد زیر است:

- نصب Node.js 24 LTS
- نصب و راه‌اندازی PM2
- نصب و پیکربندی Caddy
- نصب تمام وابستگی‌های پروژه
- ایجاد و راه‌اندازی دیتابیس SQLite
- دریافت تنظیمات اولیه ربات تلگرام
- راه‌اندازی خودکار ربات پس از نصب و Restart سرور

**پیش‌نیازها:**
- سرور Ubuntu
- دسترسی کاربر به `sudo`
- توکن ربات تلگرام از BotFather

**نکته:** برای فعال‌سازی لینک‌های Subscription با HTTPS، تنظیم دامنه و DNS معتبر موردنیاز است. پورت‌های TCP `80` و `443` نیز باید در فایروال سرور باز باشند.

پس از پایان نصب، ربات به‌صورت خودکار با PM2 اجرا خواهد شد.

## 🌟 ویژگی‌های کلیدی (Key Features)

### 🖥 مدیریت چند پنل X-UI (Multi-Panel Architecture)
- افزودن نامحدود پنل X-UI از داخل ربات تلگرام توسط ادمین (بدون تغییر کد یا فایل `.env`).
- تست خودکار اتصال (Connection Test) به پنل‌ها قبل از ذخیره‌سازی.
- رمزنگاری کلیدها و کلمه‌های عبور پنل‌ها با `AES-256-GCM` در دیتابیس.
- دریافت و همگام‌سازی (Sync) خودکار Inboundهای فعال هر پنل.

### 🔗 اتصال چند Inbound به یک محصول (Multi-Inbound Product Configuration)
- اختصاص چندین Inbound (مثلاً VLESS Reality + VLESS WS + Trojan) به یک محصول واحد.
- هنگام خرید کاربر، ربات به صورت خودکار برای **هر Inbound انتخاب‌شده یک Client جداگانه** در پنل X-UI می‌سازد.
- تمام Clientهای مربوط به یک خرید، در قالب یک **Service** یکپارچه مدیریت می‌شوند.

### 📡 سابسکریپشن یکپارچه (Unified Subscription Engine)
- ارائه **یک لینک Subscription استاندارد Base64** که شامل تمام کانفیگ‌های مربوط به آن سرویس است.
- سرور داخلی HTTP با قابلیت Rate Limiting و Auto-Header جهت آپدیت خودکار در کلاینت‌هایی مانند v2rayNG, Sing-box, Streisand, Shadowrocket, NekoBox.

### 📱 کد QR برای هر کانفیگ و Subscription
- تولید خودکار QR Code برای تک‌تک کانفیگ‌ها و همچنین لینک Subscription سرویس.

### 💳 پرداخت کارت به کارت و مدیریت فاکتورها
- ثبت شماره کارت و نام صاحب حساب از بخش تنظیمات ربات.
- ارسال رسید پرداخت توسط کاربر و تأیید/رد توسط ادمین با یک کلیک.
- **مکانیسم Idempotency و Duplicate Protection**: جلوگیری از ساخت کانفیگ تکراری در صورت کلیک چندباره ادمین.
- **قابلیت Retry Provisioning**: در صورت بروز خطای شبکه در ساخت یکی از Inboundها، ادمین می‌تواند فقط بخش ناپیوسته/شکست‌خورده را مجدداً تلاش کند.

### 🎁 سیستم کد تخفیف (Discount System)
- تعریف کدهای تخفیف درصدی یا مبلغ ثابت.
- تنظیم محدودیت تعداد استفاده، حداقل مبلغ سفارش و تاریخ انقضا.

### ⏰ مدیریت حجم و انقضا و هشدار هوشمند
- محاسبه مصرف واقعی Clientها از X-UI و زمان باقی‌مانده سرویس.
- بررسی روزانه انقضا و ارسال هشدار تلگرام پیش از پایان اعتبار.
- همگام‌سازی مصرف از X-UI هر ۳۰ دقیقه و هشدار نزدیک‌شدن به سقف حجم بر اساس GB باقی‌مانده یا درصد مصرف.
- تنظیم آستانه‌ها از بخش مدیریت ← تنظیمات: روزهای مانده تا انقضا، حجم باقی‌مانده (GB) و درصد مصرف؛ مقدار صفر هر معیار آن را غیرفعال می‌کند.
- جلوگیری از ارسال هشدار تکراری هر سرویس در فاصله ۲۴ ساعت.
- عملیات مدیریتی تمدید و افزایش حجم در سطح سرویس وجود دارد؛ خرید سلف‌سرویس افزونه با قیمت‌گذاری مستقل هنوز نیازمند تکمیل جریان سفارش و پرداخت است.

---

## 🏗 ساختار دیتابیس (Database Schema)

پروژه از دیتابیس **SQLite** با WAL Mode استفاده می‌کند که معماری آن کاملاً قابل انتقال به PostgreSQL است:

```text
xui_panels
    ↓
xui_inbounds
    ↓
product_inbounds
    ↓
products
    ↓
orders
    ↓
services
    ↓
service_clients
```

---

## 📁 ساختار پروژه (Project Structure)

```text
telegram-xui-bot/
├── database/            # پوشه ذخیره دیتابیس SQLite
├── backups/             # پوشه بکاپ‌های دیتابیس
├── scripts/
│   └── backup.js        # اسکریپت پشتیبان‌گیری دیتابیس (npm run backup)
├── src/
│   ├── app.js           # نقطه ورود اصلی برنامه (Main Entrypoint)
│   ├── bot/
│   │   ├── bot.js       # تنظیمات اصلی Grammy Bot و Router
│   │   ├── handlers/
│   │   │   ├── admin/   # کنترلرهای پنل مدیریت
│   │   │   └── user/    # کنترلرهای کاربر
│   │   ├── keyboards/   # کیبوردهای Inline و Reply فارسی
│   │   └── middlewares/ # احراز هویت، محدودیت درخواست و Session
│   ├── database/
│   │   ├── database.js  # اتصال node:sqlite با WAL Mode
│   │   └── migrations/  # اسکریپت‌های ایجاد جداول دیتابیس
│   ├── services/
│   │   ├── xuiService.js          # API Client جامع پنل X-UI (v3.6.0)
│   │   ├── panelService.js        # مدیریت پنل‌های X-UI
│   │   ├── productService.js      # مدیریت محصولات و Inboundها
│   │   ├── orderService.js        # ثبت و بروزرسانی سفارش‌ها
│   │   ├── paymentService.js       # مدیریت پرداخت‌ها و تأیید ادمین
│   │   ├── serviceService.js       # ساخت هوشمند Clientها و تمدید/افزایش حجم
│   │   ├── subscriptionService.js  # سرور HTTP سابسکریپشن Base64
│   │   ├── discountService.js      # اعتبارسنجی کدهای تخفیف
│   │   ├── notificationService.js  # ارسال اعلانات و پیام‌های تلگرام
│   │   ├── settingsService.js      # تنظیمات کارت به‌کارت و حالت نگهداری
│   │   ├── userService.js          # ثبت‌نام و مدیریت کاربران
│   │   └── qrService.js            # ساخت QR Code
│   └── utils/
│       ├── helpers.js   # توابع کمکی، AES-256، فرمت حجم
│       └── logger.js    # سیستم ثبت لوگ با Winston
├── tests/
│   └── run.js           # مجموعه تست‌های خودکار (npm test)
├── .env.example
├── ecosystem.config.js  # فایل کانفیگ PM2 برای اوبونتو
├── package.json
└── README.md
```

---

## 💻 پیش‌نیازها (Prerequisites)

- **Node.js** نسخه `22.13.0` یا بالاتر (نصب‌کنندهٔ VPS، Node.js 24 LTS نصب می‌کند)
- **npm** یا **yarn**
- یک یا چند پنل active **X-UI (v3.6.0)**
- یک **Telegram Bot Token** از `@BotFather`

---

## 🛠 راهنمای نصب و اجرا در محیط توسعه (Local Setup)

1. **کپی پروژه و نصب وابستگی‌ها:**
   ```bash
   git clone <repository_url>
   cd TelegramBot
   npm install
   ```

2. **تنظیم فایل تنظیمات محیطی (`.env`):**
   ```bash
   cp .env.example .env
   ```
   فایل `.env` را باز کرده و توکن ربات تلگرام و شناسه عدد ادمین‌ها را وارد کنید:
   ```env
   BOT_TOKEN=123456789:AA...
   ADMIN_IDS=12345678,98765432
   ENCRYPTION_KEY=super_secret_32_character_key_1234
    # Public subscription URL is detected from X-UI panel settings
   ```

3. **اجرای المان‌های دیتابیس (Migrations):**
   ```bash
   npm run migrate
   ```

4. **اجرای تست‌های هوشمند:**
   ```bash
   npm test
   ```

5. **اجرای برنامه:**
   ```bash
    npm run dev   # برای محیط توسعه با Node.js watch mode
   # یا
   npm start     # برای اجرای عادی
   ```

---

## 🚀 انتشار در GitHub و نصب روی Ubuntu

### ۱. ساخت مخزن GitHub و ارسال کد از ویندوز

1. در GitHub یک مخزن جدید بسازید و آن را **Private** انتخاب کنید. گزینه‌های افزودن README، `.gitignore` یا License را خاموش بگذارید، چون این پروژه فایل‌های خودش را دارد.
2. در VS Code از منوی **Terminal > New Terminal** یک PowerShell در پوشهٔ همین پروژه باز کنید. اگر Git روی ویندوز نصب نیست، Git for Windows را نصب کنید.
3. دستورهای زیر را اجرا کنید. در دستور `git remote add`، `USERNAME` و `REPOSITORY` را با نام حساب و مخزن خودتان عوض کنید:

   ```powershell
   git init -b main
   git add .
   git status --short
   ```

   در خروجی `git status` نباید `.env`، فایل‌های دیتابیس، بکاپ‌ها یا `node_modules` دیده شوند. این موارد در `.gitignore` هستند. اگر فایل ناشناسی حاوی رمز یا توکن دیدید، قبل از ادامه آن را بررسی کنید.

   ```powershell
   git commit -m "Prepare bot for Ubuntu deployment"
   git remote add origin https://github.com/USERNAME/REPOSITORY.git
   git push -u origin main
   ```

    اگر Git نام و ایمیل خواست، آن‌ها را یک بار تنظیم کنید:

    ```powershell
    git config --global user.name "Your Name"
    git config --global user.email "your-email@example.com"
    ```

    سپس `git commit` و `git push` را دوباره اجرا کنید. برای ورود، از پنجرهٔ مرورگر Git Credential Manager استفاده کنید؛ رمز GitHub را در چت یا داخل فایل پروژه ننویسید.

### ۲. اجازهٔ خواندن مخزن خصوصی از VPS

روی VPS با کاربر عادی Ubuntu (نه `root`) یک کلید Deploy بسازید و کلید عمومی را نمایش دهید:

```bash
ssh-keygen -t ed25519 -C "telegram-xui-vps"
cat ~/.ssh/id_ed25519.pub
```

برای سؤال محل ذخیره، Enter بزنید. برای نصب خودکار و بدون ورود تعاملی، می‌توانید passphrase را خالی بگذارید؛ کلید فقط باید به همین VPS دسترسی داشته باشد. متن نمایش‌داده‌شده با پسوند `.pub` را در GitHub، در مخزن خودتان از مسیر **Settings > Deploy keys > Add deploy key** اضافه کنید و گزینهٔ دسترسی نوشتن را فعال نکنید.

### ۳. نصب ربات روی VPS

در GitHub از دکمهٔ **Code > SSH** آدرس مخزن را بردارید. سپس در ترمینال VPS دستورها را اجرا کنید؛ آدرس نمونه را با آدرس مخزن خودتان جایگزین کنید:

```bash
sudo apt update
sudo apt install -y git
git clone git@github.com:USERNAME/REPOSITORY.git telegram-xui-bot
cd telegram-xui-bot
bash install.sh
```

اسکریپت Node.js 24 LTS و PM2 را نصب می‌کند، وابستگی‌ها را می‌سازد و ربات را برای شروع خودکار بعد از reboot تنظیم می‌کند. نصب با `root` یا کاربر دارای `sudo` پشتیبانی می‌شود. بار اول، توکن BotFather را مخفیانه می‌پرسد، شناسهٔ عددی ادمین را می‌گیرد و کلید رمزنگاری را خودش می‌سازد. شناسهٔ عددی تلگرام را می‌توانید از ربات `@userinfobot` بگیرید. نصب به دامنه، Caddy یا باز کردن پورت‌های وب نیاز ندارد. پس از افزودن پنل X-UI، ربات آدرس Subscription را فقط از تنظیمات همان پنل شناسایی می‌کند؛ اگر شناسایی نشد، می‌توانید آن را از بخش ویرایش پنل به‌صورت دستی وارد کنید. فایل `.env` با دسترسی محدود ساخته می‌شود و در GitHub قرار نمی‌گیرد.

برای دریافت لینک Subscription، قابلیت Subscription را در تنظیمات X-UI فعال و آدرس عمومی آن را در پنل تنظیم کنید. اگر پنل آدرس ساب عمومی نداشته باشد، ربات همچنان کانفیگ‌های تکی را ارسال می‌کند اما لینک تجمیعی Subscription ارائه نمی‌دهد. ربات برای polling تلگرام به پورت ورودی جداگانه‌ای نیاز ندارد.

### ۴. کنترل و به‌روزرسانی

وضعیت و گزارش اجرای ربات:

```bash
pm2 status
pm2 logs telegram-xui-bot
```

برای دریافت تغییرات جدید از GitHub و اعمال آن‌ها، در پوشهٔ پروژه اجرا کنید:

```bash
git pull
bash install.sh
```

اجرای دوبارهٔ نصب‌کننده فایل `.env`، دیتابیس و بکاپ‌ها را پاک یا بازنویسی نمی‌کند. قبل از تغییرات مهم، با `npm run backup` از دیتابیس نسخهٔ پشتیبان بگیرید.

---

## 💾 اسکریپت پشتیبان‌گیری (Database Backup)

برای تهیه نسخه پشتیبان از دیتابیس به صورت دستی یا زمان‌بندی‌شده:

```bash
npm run backup
```
فایل‌های بکاپ در مسیر `./backups/backup_YYYY-MM-DD...db` ذخیره شده و سیستم به طور خودکار فقط ۳۰ بکاپ اخیر را نگه می‌دارد.

---

## 🔒 امنیت (Security Measures)

1. **رمزنگاری کلمات عبور پنل‌ها**: رمزگذاری جدید با AES-256-GCM و احراز اصالت داده انجام می‌شود. رمزهای قدیمی AES-CBC در اولین اجرای برنامه به‌صورت خودکار و با همان کلید به GCM تبدیل می‌شوند. `ENCRYPTION_KEY` را پس از نصب حفظ کنید؛ عوض‌کردن آن مانع رمزگشایی داده‌های ذخیره‌شده می‌شود.
2. **لینک‌های Subscription**: ربات ابتدا آدرس Subscription بومی هر پنل X-UI را استفاده می‌کند و در صورت نبودن آن، لینک تجمیعی را نمایش نمی‌دهد و به دامنهٔ جداگانه‌ای fallback نمی‌کند؛ بنابراین نصب به دامنه یا reverse proxy جداگانه وابسته نیست. پاسخ‌های سرویس داخلی cache نمی‌شوند.
3. **TLS پنل‌ها**: در production اتصال HTTP به X-UI رد می‌شود و اعتبار گواهی TLS بررسی می‌شود. برای CA خصوصی، مسیر گواهی را در `XUI_CA_CERT` مشخص کنید؛ اعتبارسنجی گواهی را خاموش نکنید.
4. **محافظت در برابر Callbackهای جعلی و SQL Injection**: تمام کوئری‌ها با Prepared Statements در `node:sqlite` اجرا می‌شوند.
5. **محدودسازی درخواست‌ها (Rate Limiting)**: محافظت از متدهای ربات و لینک‌های سابسکریپشن در برابر Spam / DoS.
6. **عدم ثبت اطلاعات حساس در لوگ‌ها**: متن کامل پیام‌های Telegram در خطاها ثبت نمی‌شود.

---

## 📝 لایسنس

این پروژه تحت لایسنس **MIT** منتشر شده است.
