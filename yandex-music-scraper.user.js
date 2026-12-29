(() => {
  if (!/music\.yandex\./.test(location.host)) { alert('Запусти на music.yandex.ru'); return }

  const API = 'https://api.music.yandex.ru'
  const CFG = {
    uid: '',          // оставь пустым — определится автоматически
    auth: '',         // Authorization-заголовок, если API ругается 401/403
    delayMs: 300,
    retry: 3,
    chunkSize: 100,
    familiarForLikedArtists: false
  }

  const tracks = new Map()
  const likedArtists = new Map()
  const familiar = new Map()
  const artistNames = new Map()
  const debug = { uid: null, tracksVia: null, errors: [] }
  let targets = []
  let running = true
  let phase = 'init'
  let status = ''
  window.__YM = { tracks, likedArtists, familiar, debug, CFG }

  const injectStyles = () => {
    if (document.getElementById('ym-scraper-styles')) return
    const style = document.createElement('style')
    style.id = 'ym-scraper-styles'
    style.textContent = `
      #ym-scraper{position:fixed;top:24px;right:24px;z-index:999999;width:290px;background:#0e0e0e;border:1px solid #222;border-radius:12px;padding:18px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Courier New',monospace;font-size:12px;color:#999;box-shadow:0 8px 40px rgba(0,0,0,.6)}
      #ym-scraper .h{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
      #ym-scraper .l{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#444}
      #ym-scraper .dot{width:7px;height:7px;border-radius:50%;background:#3b3b3b}
      #ym-scraper .dot.a{background:#c8f560;box-shadow:0 0 8px rgba(200,245,96,.5)}
      #ym-scraper .c{font-size:34px;color:#f0f0f0;line-height:1;margin:6px 0}
      #ym-scraper .m{font-size:10px;color:#555;margin:4px 0}
      #ym-scraper .s{font-size:11px;color:#666;min-height:14px;margin:10px 0 12px;word-break:break-word}
      #ym-scraper button{width:100%;padding:9px 12px;border:1px solid #2a2a2a;border-radius:8px;background:transparent;color:#ccc;font:inherit;font-size:11px;letter-spacing:.06em;cursor:pointer;text-align:left;margin-top:8px;transition:all .2s}
      #ym-scraper button:hover{background:#1a1a1a;border-color:#444;color:#fff}
      #ym-scraper button.p{border-color:#c8f560;color:#c8f560}
      #ym-scraper button.p:hover{background:rgba(200,245,96,.07)}
      #ym-scraper .f{margin-top:12px;font-size:10px;color:#2e2e2e}
      #ym-scraper .f span{color:#c8f560}
    `
    document.head.appendChild(style)
  }
  const getPanel = () => {
    let p = document.getElementById('ym-scraper')
    if (!p) { p = document.createElement('div'); p.id = 'ym-scraper'; document.body.appendChild(p) }
    return p
  }
  const renderPanel = (s) => {
    if (s !== undefined) status = s
    const panel = getPanel()
    panel.innerHTML = `
      <div class="h"><div class="l">Track Collector</div><div class="dot ${phase !== 'done' ? 'a' : ''}"></div></div>
      <div class="c">${tracks.size}</div>
      <div class="m">артистов ${likedArtists.size} • знакомое вам ${familiar.size}${targets.length ? '/' + targets.length : ''}</div>
      <div class="s">${status || (phase === 'done' ? 'Готово' : 'Работаю...')}</div>
      ${phase === 'done' ? `
        <button id="ym-dl-all" class="p">📥 collection.txt (всё)</button>
        <button id="ym-dl-txt">📥 tracks.txt</button>
        <button id="ym-dl-art">📥 artists.txt</button>
        <button id="ym-dl-fam">📥 familiar.txt</button>
        <button id="ym-dl-dbg">📥 debug.json</button>` : `
        <button id="ym-stop">✕ Остановить и сохранить</button>`}
      <div class="f">v8 | by <span>Nine</span></div>`
    const on = (id, fn) => { const b = document.getElementById(id); if (b) b.onclick = fn }
    on('ym-stop', () => { running = false; renderPanel('Останавливаюсь...') })
    on('ym-dl-all', () => downloadFile(formatAll(), 'collection.txt', 'text/plain'))
    on('ym-dl-txt', () => downloadFile(tracksTxt(), 'tracks.txt', 'text/plain'))
    on('ym-dl-art', () => downloadFile(artistsTxt(), 'artists.txt', 'text/plain'))
    on('ym-dl-fam', () => downloadFile(familiarTxt(), 'familiar.txt', 'text/plain'))
    on('ym-dl-dbg', () => downloadFile(JSON.stringify(debug, null, 2), 'debug.json', 'application/json'))
  }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  const api = async (path, opts = {}) => {
    for (let a = 0; a <= CFG.retry; a++) {
      const headers = { 'Accept': 'application/json' }
      if (CFG.auth) headers['Authorization'] = CFG.auth
      if (opts.body) headers['Content-Type'] = 'application/x-www-form-urlencoded'
      let r
      try {
        r = await fetch(API + path, { method: opts.method || 'GET', credentials: 'include', headers, body: opts.body })
      } catch (e) { if (a < CFG.retry) { await sleep(1000 * (a + 1)); continue } throw e }
      if (r.status === 429 || r.status >= 500) { await sleep(1500 * (a + 1)); continue }
      if (r.status === 401 || r.status === 403) throw new Error('AUTH ' + r.status + ' ' + path)
      if (!r.ok) throw new Error(r.status + ' ' + path)
      const j = await r.json()
      return (j && typeof j === 'object' && 'result' in j) ? j.result : j
    }
    throw new Error('retry limit ' + path)
  }
  const addTrack = (t) => {
    if (!t || typeof t !== 'object') return
    const id = String(t.id ?? '')
    const title = String(t.title ?? '')
    if (!id || !title || tracks.has(id)) return
    const names = [], ids = []
    for (const a of (Array.isArray(t.artists) ? t.artists : [])) {
      if (!a) continue
      const aid = a.id != null ? String(a.id) : null
      if (aid) { ids.push(aid); if (a.name) artistNames.set(aid, a.name) }
      if (a.name) names.push(a.name)
    }
    tracks.set(id, { id, title: title.slice(0, 200), artists: names.join(', ').slice(0, 200), artistIds: [...new Set(ids)] })
  }
  const getArtistName = async (id) => {
    if (artistNames.has(id)) return artistNames.get(id)
    const la = likedArtists.get(id)
    if (la && la.name) return la.name
    try { const j = await api(`/artists/${id}/info`); if (j.artist?.name) { artistNames.set(id, j.artist.name); return j.artist.name } } catch (e) {}
    return `artist/${id}`
  }
  const downloadFile = (content, filename, type) => {
    const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
    URL.revokeObjectURL(url)
  }

  const loadTracks = async () => {
    phase = 'tracks'
    renderPanel('Треки: пробую одним запросом...')
    try {
      const j = await api('/landing-blocks/collection/playlist-with-likes?count=1000')
      const total = j.summary?.count
      if (Array.isArray(j.tracks) && j.tracks.length && (total == null || j.tracks.length >= total)) {
        j.tracks.forEach(addTrack)
        debug.tracksVia = 'landing-block'
      }
    } catch (e) { debug.errors.push({ stage: 'tracks-landing', error: String(e) }) }
    if (tracks.size || !running) return
    renderPanel('Треки: список лайков...')
    const j = await api(`/users/${CFG.uid}/likes/tracks`)
    const arr = j.library?.tracks || j.tracks || []
    const ids = []
    for (const t of arr) {
      if (t == null) continue
      if (typeof t === 'object') { const tid = t.id != null ? String(t.id) : null; if (tid) ids.push(t.albumId ? `${tid}:${t.albumId}` : tid) }
      else ids.push(String(t))
    }
    debug.tracksVia = 'likes+batch'
    debug.likedIds = ids.length
    for (let i = 0; i < ids.length; i += CFG.chunkSize) {
      if (!running) break
      renderPanel(`Треки: ${Math.min(i + CFG.chunkSize, ids.length)}/${ids.length}`)
      try {
        const data = await api('/tracks', { method: 'POST', body: 'track-ids=' + encodeURIComponent(ids.slice(i, i + CFG.chunkSize).join(',')) })
        ;(Array.isArray(data) ? data : []).forEach(addTrack)
      } catch (e) {
        debug.errors.push({ stage: 'tracks-batch', offset: i, error: String(e) })
        if (String(e.message).includes('AUTH')) throw e
      }
      await sleep(CFG.delayMs)
    }
  }

  const loadArtists = async () => {
    phase = 'artists'
    renderPanel('Любимые артисты...')
    let page = 0, pageSize = 100, total = null, guard = 0
    while (guard++ < 200 && running) {
      let j
      try { j = await api(`/users/${CFG.uid}/likes/artists/page?page=${page}&pageSize=${pageSize}`) }
      catch (e) { if (pageSize > 20) { pageSize = 20; continue } throw e }
      const arr = Array.isArray(j.artists) ? j.artists : []
      for (const a of arr) {
        const id = String(a.id)
        likedArtists.set(id, { id, name: a.name || '' })
        if (a.name) artistNames.set(id, a.name)
      }
      if (j.pager) { total = j.pager.total ?? total; if (j.pager.perPage) pageSize = Math.min(pageSize, j.pager.perPage) }
      renderPanel(`Артисты: ${likedArtists.size}${total != null ? '/' + total : ''}`)
      if (!arr.length) break
      if (total != null && likedArtists.size >= total) break
      if (!j.pager && arr.length < pageSize) break
      page++
      await sleep(CFG.delayMs)
    }
  }

  const loadFamiliar = async () => {
    phase = 'familiar'
    const set = new Set()
    tracks.forEach(t => t.artistIds.forEach(id => set.add(id)))
    if (CFG.familiarForLikedArtists) likedArtists.forEach((_, id) => set.add(id))
    targets = [...set]
    let i = 0
    for (const id of targets) {
      if (!running) break
      renderPanel(`Знакомое вам: ${++i}/${targets.length}`)
      const name = await getArtistName(id)
      try {
        const j = await api(`/artists/${id}/familiar-you/info?withWaveInfo=true&withCollectionInfo=true`)
        familiar.set(id, { name, wave: j.wave?.trackCount ?? 0, collection: j.collection?.trackCount ?? 0, albums: j.collection?.albumCount ?? 0 })
      } catch (e) {
        debug.errors.push({ stage: 'familiar', id, error: String(e) })
        familiar.set(id, { name, wave: null, collection: null, albums: null })
        if (String(e.message).includes('AUTH')) throw e
      }
      await sleep(CFG.delayMs)
    }
  }

  // ===== выгрузки =====
  const tracksTxt = () => [...tracks.values()].map(t => `${t.artists} - ${t.title}`).join('\n')
  const artistsTxt = () => [...likedArtists.values()].map(a => a.name || `artist/${a.id}`).sort((a, b) => a.localeCompare(b, 'ru')).join('\n')
  const familiarTxt = () => [...familiar.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    .map(r => `${r.name} - ${r.wave ?? '?'}/${r.collection ?? '?'}/${r.albums ?? '?'}`).join('\n')
  const formatAll = () => {
    const sep = '\n\n-----------\n\n'
    return [
      'Любимые треки:\n' + tracksTxt(),
      'Любимые исполнители:\n' + artistsTxt(),
      'Знакомое вам: (Имя артиста - слушали в моей волне/У вас в коллекции/Альбомы в коллекции)\n' + familiarTxt()
    ].join(sep) + '\n'
  }

  const finish = (msg) => {
    phase = 'done'
    debug.counts = { tracks: tracks.size, likedArtists: likedArtists.size, familiar: familiar.size }
    console.log('[YM] готово:', debug.counts)
    renderPanel(msg || 'Готово к скачиванию')
  }
  const run = async () => {
    injectStyles(); renderPanel('Инициализация...')
    if (!CFG.uid) {
      try { const j = await api('/account/status'); CFG.uid = String(j.account?.uid ?? '') } catch (e) {}
      if (!CFG.uid) CFG.uid = prompt('Введи свой uid (число):') || ''
    }
    debug.uid = CFG.uid
    try {
      await loadTracks(); console.log('[YM] треков:', tracks.size)
      if (running && CFG.uid) { await loadArtists(); console.log('[YM] артистов:', likedArtists.size) }
      if (running) await loadFamiliar()
      finish()
    } catch (e) {
      console.error('[YM]', e)
      debug.errors.push({ stage: 'fatal', error: String(e) })
      if (String(e.message).includes('AUTH')) {
        console.warn('[YM] 401/403: скопируй заголовок Authorization из DevTools→Network в CFG.auth и перезапусти.')
        finish('Ошибка доступа 401/403 — см. консоль')
      } else finish('Ошибка: ' + e.message)
    }
  }
  run()
})()