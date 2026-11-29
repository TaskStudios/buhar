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
