# Buhar

SteamPipe yükleme ve sürüm takip uygulaması (Electron).

- Geliştirme: `npm install`, `npm run dev`, `npm test`
- Yerel kurulum paketi: `npm run dist` → `dist/Buhar-Setup-<sürüm>.exe`

## Dağıtım

Kod bu private depoda kalır. Kurulum dosyaları ve güncellemeler public
`TaskStudios/buhar-releases` deposunun Releases bölümünde yayımlanır, kullanıcılar
token girmeden güncelleme alır.

Actions'ın oraya yazabilmesi için bu depoda `RELEASES_TOKEN` adlı bir secret
gerekir: TaskStudios sahipli, yalnızca `buhar-releases`, *Contents: Read and write*.

## Yeni sürüm çıkarmak

```
npm version patch      # veya minor / major
git push --follow-tags
```
