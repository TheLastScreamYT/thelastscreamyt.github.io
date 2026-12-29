# THE LAST SCREAM — Website Setup Guide (हिंदी)

इस package में दो हिस्से हैं:

| Folder | क्या है | कहाँ जाएगा |
|---|---|---|
| `site/` | पूरी website (index.html + thumbnails + logo) | GitHub Pages (public repo) |
| `worker/worker.js` | Payment + Download backend | Cloudflare Worker (free) |

**Backend क्यों ज़रूरी है?** GitHub Pages सिर्फ़ static files चलाता है। अगर FamGateway API key website में डालेंगे तो कोई भी page source खोलकर key देख लेगा। और अगर skill की ZIP website repo में रखेंगे तो कोई भी बिना pay किए download कर लेगा। इसलिए key और ZIP दोनों Cloudflare Worker के पीछे छुपे रहते हैं — website सिर्फ़ Worker से बात करती है।

```
Customer → Website (GitHub Pages) → Worker (Cloudflare) → FamGateway (QR + payment check)
                                          └→ Private GitHub repo (skill ZIP, सिर्फ़ paid customer को)
```

सब कुछ phone से हो जाता है। कुल समय लगभग 20–30 मिनट।

---

## Step 1 — Skill की ZIP के लिए Private repo

1. GitHub (account: **TheLastScreamYT**) → **New repository** → नाम: `tls-private` → **Private** चुनें → Create.
2. **Add file → Upload files** → अपनी `horror-video-maker.zip` चुनें → **Commit changes**.
   - ZIP के अंदर `horror-video-maker/SKILL.md` होना चाहिए (आपकी zip में है) — Claude में upload के लिए यही ज़रूरी है।

## Step 2 — GitHub Token (Worker को ZIP पढ़ने की इजाज़त)

1. GitHub → Profile photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Token name: `tls-worker`.
3. **Repository access → Only select repositories →** `tls-private`.
4. **Permissions → Repository permissions → Contents → Read-only**.
5. **Generate token** → token copy कर लें (सिर्फ़ एक बार दिखता है)।
   - Token की expiry date याद रखें। Expire होने पर नया token बनाकर Worker में `GH_TOKEN` बदल देना, वरना download रुक जाएगा।

## Step 3 — Cloudflare Worker (Payment backend)

1. **dash.cloudflare.com** पर free account बनाएँ।
2. **workers.dev subdomain** `thelastscreamyt` रखें — **Workers & Pages** page पर दाईं तरफ़ *Subdomain* → **Change** → `thelastscreamyt` → Save. (Website में Worker URL पहले से इसी नाम से डाला है।)
3. **Workers & Pages → Create → Create Worker** → नाम बिल्कुल यही: `the-last-scream-api` → **Deploy**.
   - Worker का URL ऐसा दिखना चाहिए: `https://the-last-scream-api.thelastscreamyt.workers.dev`
   - अगर `thelastscreamyt` subdomain नहीं मिला (पहले से किसी ने ले लिया), तो Worker page पर जो URL दिखे वह मुझे भेज दें, या `index.html` में `API_BASE` में वही डाल दें।
4. **Edit code** → पहले से लिखा सारा code हटाएँ → `worker/worker.js` का पूरा code paste करें → **Deploy**.
5. Worker → **Settings → Variables and Secrets → Add** — ये सब डालें:

| Name | Type | Value |
|---|---|---|
| `FAM_API_KEY` | **Secret** | आपकी FamGateway API key |
| `TOKEN_SECRET` | **Secret** | कोई भी लंबा random text (40–60 अक्षर, जैसे `Tls2026xQ9...`) |
| `GH_TOKEN` | **Secret** | Step 2 वाला token |
| `GH_REPO` | Text | `TheLastScreamYT/tls-private` |
| `GH_FILE` | Text | `horror-video-maker.zip` |
| `ALLOWED_ORIGINS` | Text | `https://thelastscreamyt.github.io` |
| `PRICE` | Text | `99` (optional — default 99) |

6. **Deploy** दबाएँ।
7. Check करें: browser में खोलें
   `https://the-last-scream-api.thelastscreamyt.workers.dev/api/health`
   `configured` में `fam_api_key`, `token_secret`, `file` तीनों **true** दिखने चाहिए।

> ⚠️ `TOKEN_SECRET` एक बार डालने के बाद कभी मत बदलना। बदला तो पुराने customers के Purchase Code काम करना बंद कर देंगे।

## Step 4 — Website (GitHub Pages)

1. `index.html` में सब पहले से set है — कुछ बदलना नहीं:
   - Worker URL: `https://the-last-scream-api.thelastscreamyt.workers.dev`
   - Share preview (WhatsApp/Telegram): `https://thelastscreamyt.github.io/`
2. GitHub (account **TheLastScreamYT**) → **New repository** → नाम बिल्कुल यही: `thelastscreamyt.github.io` → **Public** → Create.
   - इस नाम से website का URL छोटा और साफ़ बनता है: `https://thelastscreamyt.github.io/`
3. **Add file → Upload files** → `site/` folder के **अंदर की सारी files** चुनें (folder नहीं, files — सब एक ही जगह रहती हैं, इसलिए phone से upload आसान है) → **Commit changes**.
4. Repo → **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save** (अक्सर इस नाम वाले repo में यह अपने आप चालू हो जाता है)।
5. 1–2 मिनट बाद website चालू: `https://thelastscreamyt.github.io/`

> बाद में कुछ बदलना हो तो GitHub पर `index.html` खोलकर ✏️ (Edit) से सीधे बदल सकते हैं।

## Step 5 — Demo Videos (इन्हीं नामों से upload करें)

| Thumbnail (पहले से डाला है) | Video file का नाम | Format |
|---|---|---|
| `thumb-aakhiri-call.jpg` — आख़िरी कॉल | `video-aakhiri-call.mp4` | 9:16 Reel |
| `thumb-meri-awaaz.jpg` — मेरी आवाज़ | `video-meri-awaaz.mp4` | 9:16 Reel |
| `thumb-leather-wala-bhoot.jpg` — लेदर वाला भूत | `video-leather-wala-bhoot.mp4` | 9:16 Reel |
| `thumb-the-last-scream-youtube.jpg` — The Last Scream | `video-the-last-scream-youtube.mp4` | 16:9 YouTube |
| `thumb-the-last-scream-square.jpg` — The Last Scream | `video-the-last-scream-square.mp4` | 1:1 Post |

- Videos को भी उसी `thelastscreamyt.github.io` repo में बाकी files के साथ upload करें।
- Format: **MP4 (H.264)**। GitHub पर browser से एक file **25 MB** तक ही upload होती है।
- Video बड़ा हो तो YouTube पर डालें और `index.html` में `DEMOS` के अंदर `video:` की जगह YouTube link डाल दें, जैसे:
  `video: 'https://youtube.com/shorts/XXXXXXXX'` — website खुद YouTube player चला देगी।
- जब तक video upload नहीं करेंगे, उस thumbnail पर “यह demo video जल्द आ रहा है” दिखेगा — website टूटेगी नहीं।
- नया demo जोड़ना हो तो `DEMOS` में एक line और जोड़ दें (thumbnail + video नाम के साथ)।

## Step 6 — Test

1. Website खोलें → **₹99 खरीदें** → QR आना चाहिए।
2. असली ₹99 pay करके देखें (FamGateway पैसा सीधे आपके FamPay में भेजता है)।
3. 3–5 सेकंड में “Payment सफल!” + Download button + Purchase Code आना चाहिए।
4. Download हुई ZIP को Claude, ChatGPT और Gemini — तीनों पर upload करके एक-एक video बनाकर देखें। Website पर तीनों के नाम हैं, इसलिए बेचने से पहले हर जगह एक बार चलाकर देख लेना ज़रूरी है।

---

## Customer को क्या-क्या मिलता है (website अपने आप करती है)

- QR + “UPI App में Pay करें” button (mobile पर सीधे PhonePe/GPay/Paytm खुलता है)
- 5 मिनट का timer, हर 4 सेकंड में payment check
- UPI app से लौटने पर page reload हो जाए तब भी payment अपने आप resume होता है
- Payment के बाद Download button + **Purchase Code** (जैसे `fg_DYCBZH5D.07e2995...`)
- उसी phone पर “मेरी Skill” button से दोबारा download; किसी और phone से Purchase Code डालकर download
- QR का समय खत्म होने के बाद हुआ payment भी “फिर से चेक करें” से मिल जाता है
- Download link 30 मिनट चलता है और हर बार नया बनता है — असली ZIP का पता किसी को नहीं दिखता

## Security (ज़रूरी)

- API key **सिर्फ़** Cloudflare Worker के Secret में। `index.html` या किसी GitHub repo में कभी नहीं।
- Price Worker में fix है — कोई browser से amount बदलकर ₹1 में नहीं खरीद सकता। कम amount आया तो download नहीं मिलेगा।
- हर order का Purchase Code उसी order से बँधा है, इसलिए आपकी दूसरी shops (Yukiro/RAVAN) के FamGateway orders से यह skill download नहीं हो सकती।
- आपने API key chat में भेजी थी। Code में वह कहीं नहीं डाली गई है। चाहें तो FamGateway dashboard (API Keys) से नई key बनाकर Worker में डाल दें।

## Price बदलना हो तो

1. Worker में `PRICE` variable बदलें (असली charge यही है)।
2. `index.html` में `₹99` लिखा text (कई जगह) और CONFIG में `PRICE` बदलें।

## दिक्कत आए तो

| दिखा क्या | मतलब / हल |
|---|---|
| “Payment अभी चालू नहीं है” | `index.html` में `API_BASE` नहीं बदला |
| “Payment gateway से order नहीं बन पाया… FamPay Gmail not connected” | FamGateway → Integrations में Gmail + App Password डालें, और Gmail में IMAP ON करें |
| `/api/health` में `file: false` | `GH_TOKEN`, `GH_REPO`, `GH_FILE` चेक करें |
| Download पर “File नहीं मिली” | Token expire / repo या file का नाम गलत / token को `tls-private` की permission नहीं |
| Payment हुआ पर अटका है | 1–2 मिनट बाद “फिर से चेक करें” — FamGateway देर से आया payment भी पकड़ लेता है |
| Customer का “Purchase Code गलत है” | पूरा code (बिंदु `.` के बाद वाला हिस्सा भी) copy करना होगा |
