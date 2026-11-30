# Buhar

SteamPipe yükleme ve sürüm takip uygulaması (Electron).

- Geliştirme: `npm install`, `npm run dev`, `npm test`
- Yerel kurulum paketi: `npm run dist` → `dist/Buhar-Setup-<sürüm>.exe`

## Dağıtım

Kod bu private depoda kalır. Kurulum dosyaları ve güncellemeler public
`TaskStudios/buhar-releases` deposunun Releases bölümünde yayımlanır, kullanıcılar
token girmeden güncelleme alır.

Yayını TaskStudios'un GitHub App'i yapar (kişisel hesap görünmez). Bu depoda iki
secret gerekir: `RELEASES_APP_ID` ve `RELEASES_APP_KEY` (App'in .pem özel anahtarı).
App yalnızca `buhar-releases` deposuna kurulu, izni *Contents: Read and write*.

## Yeni sürüm çıkarmak

```
npm version patch      # veya minor / major
git push --follow-tags
```

## Vice modülü olarak

Buhar, [Vice Terminal](https://github.com/OxygenButBeta/vice) içinde bir sekme olarak da çalışır.
Vice → Modules → **Add from Git URL** → `https://github.com/TaskStudios/buhar`

- `vice-module.json` modül tanımıdır; Vice `src/main/main.js`'i ayrı bir süreçte, arayüzü
  (`src/renderer`) bir sekmede çalıştırır. Kod değişmeden çalışır: pencere/tepsi/kısayol
  çağrıları Vice içinde etkisizdir, bildirimler ve dosya seçme pencereleri Vice üzerinden açılır.
- Sürüm yükseltirken `vice-module.json` içindeki `version`'ı da `package.json` ile aynı yap.
- Vice içindeki Buhar kendi verisini ayrı tutar; bağımsız Buhar'daki projeler otomatik gelmez.

