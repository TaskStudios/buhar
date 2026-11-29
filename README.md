# Buhar

SteamPipe yükleme ve sürüm takip uygulaması (Electron).

- Geliştirme: `npm install`, `npm run dev`, `npm test`
- Yerel kurulum paketi: `npm run dist` → `dist/Buhar-Setup-<sürüm>.exe`

## Yeni sürüm çıkarmak

```
npm version patch      # veya minor / major — package.json + git etiketi
git push --follow-tags
```

GitHub Actions derler ve Release'e yükler; kurulu uygulamalar güncellemeyi kendisi indirir.
Uygulamanın private depoyu okuyabilmesi için Ayarlar → Güncellemeler'e
TaskStudios/buhar için "Contents: Read-only" izinli fine-grained token girilmelidir.
