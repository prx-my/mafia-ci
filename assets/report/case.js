/* Mafia CI case page: the prototype's stage script (scratch/frontend/prototype/play.part and
   logic.part), driven by the case's JSON (<script type="application/json" id="mc-data">) instead of
   the hard-coded mdutils case. Every data string is escaped before it reaches innerHTML. Progress
   lives in memory only. Shared by every case of a night. */
(() => {
  const r = document.getElementById('mc014'), src = document.getElementById('mc-data')
  if (!r || !src) return
  let D
  try { D = JSON.parse(src.textContent || '') } catch { return }
  document.documentElement.classList.add('js')
  document.querySelectorAll('.linear').forEach(e => { e.hidden = true })
  r.hidden = false
  const q = s => r.querySelector(s), all = s => Array.from(r.querySelectorAll(s))
  const scene = q('.scene'), points = q('.points'), tray = q('.under'), layer = q('.overlay'), paper = q('.file'), speech = q('.say')
  const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const h = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c])
  const num = v => (Number.isFinite(+v) ? +v : 0)
  const safeUrl = u => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '')
  const glyphs = {
    back: 'M20 12H4m7-7-7 7 7 7', next: 'M4 12h16m-7-7 7 7-7 7', exit: 'M5 5l14 14M5 19 19 5', play: 'M6 4l13 8-13 8z', aim: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', off: 'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m-6 0 6-6', on: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14', folder: 'M2 6h8l2 2h10v12H2zM2 6V4h7l2 2', search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6', check: 'M4 13l5 5L20 6', flip: 'M3 8h18l-4-4M21 16H3l4 4', menu: 'M4 6h16M4 12h16M4 18h16'
  }
  const icon = k => (k ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${glyphs[k]}"/></svg>` : '')
  /** `l` is HTML: callers escape data. */
  const btn = (k, l, i = '', cls = '') => `<button type="button" class="cursor-interaction ${cls}" data-do="${h(k)}">${icon(i)}${l}</button>`
  const list = items => '<div class="list">' + items.map(([k, l]) => btn(k, h(l) + icon('next'))).join('') + '</div>'
  const actions = (...arr) => '<div class="row">' + arr.filter(Boolean).map(([k, l, i], j) => btn(k, h(l), i, j ? '' : 'main')).join('') + '</div>'
  /** `b` is HTML: callers escape data. */
  const entry = (a, b) => `<div class="entry"><strong>${h(a)}</strong><span>${b}</span></div>`
  const code = t => `<code>${h(t)}</code>`
  const ext = (url, label) => {
    const u = safeUrl(url)
    return u ? `<a class="ext" href="${h(u)}" rel="external noopener noreferrer">${h(label)} <span>↗ opens online</span></a>` : ''
  }
  const samp = row => `<samp class="${h(row.tone)}">${h(row.result)}</samp>`
  const areas = D.areas || {}
  const clues = D.clues || []
  const steps = D.steps || []
  const rows = D.rows || []
  const text = D.text || {}
  const init = { view: 'office', marks: true, clues: [], replayed: false, solved: false }
  let s = { ...init }, current = '', last = '', step = 0, toastTimer, catCount = 0, ac, ambient, sound = false
  if (!still) {
    for (let i = 0; i < 70; i++) {
      const el = document.createElement('i')
      el.style.cssText = `left:${Math.random() * 116}%;opacity:${0.08 + Math.random() * 0.35};animation-duration:${0.55 + Math.random() * 0.7}s;animation-delay:-${Math.random() * 3}s;transform:skew(-10deg)`
      q('.rain').appendChild(el)
    }
  }
  function tone(hz, d = 0.09, v = 0.05, end = hz) {
    if (!sound || !ac) return
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime
    o.frequency.setValueAtTime(hz, t); o.frequency.exponentialRampToValueAtTime(end, t + d)
    g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(v, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    o.connect(g); g.connect(ac.destination); o.start(); o.stop(t + d + 0.02)
  }
  function audio(force) {
    try {
      if (!ac) {
        if (force === false) return
        ac = new (window.AudioContext || window.webkitAudioContext)()
        const b = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate), a = b.getChannelData(0)
        for (let i = 0; i < a.length; i++) a[i] = Math.random() * 2 - 1
        const f = ac.createBiquadFilter(), source = ac.createBufferSource()
        f.type = 'lowpass'; f.frequency.value = 1050; ambient = ac.createGain(); ambient.gain.value = 0; source.buffer = b; source.loop = true; source.connect(f); f.connect(ambient); ambient.connect(ac.destination); source.start()
      }
      sound = force ?? !sound; if (sound) ac.resume(); ambient.gain.setTargetAtTime(sound ? 0.072 : 0, ac.currentTime, 0.1); tone(740, 0.15)
    } catch { sound = false; say('Audio is unavailable in this viewer.') }
    footer()
  }
  function say(t) { clearTimeout(toastTimer); speech.textContent = t; speech.hidden = false; toastTimer = setTimeout(() => { speech.hidden = true }, 4200) }
  function footer() {
    const next = clues.length && !s.solved ? 'Clues found: ' + s.clues.length + ' of ' + clues.length : 'Case menu'
    q('[data-do="guide"]').innerHTML = icon('menu') + h(next)
    q('[data-do="marks"]').innerHTML = icon('aim') + '<span class="hideText">Hints</span>'
    q('[data-do="audio"]').innerHTML = icon(sound ? 'on' : 'off') + '<span class="hideText">' + (sound ? 'Sound on' : 'Sound off') + '</span>'
    q('[data-do="marks"]').setAttribute('aria-pressed', s.marks)
    q('[data-do="audio"]').setAttribute('aria-pressed', sound)
    points.classList.toggle('quiet', !s.marks)
    all('button').forEach(b => b.classList.add('cursor-interaction'))
  }
  /** The hotspot that leads: the next clue, the replay, the verdict, then the file. */
  function keyOf() {
    if (s.view === 'office') return areas.wall && D.wall ? (s.solved ? 'desk' : 'wall') : 'desk'
    if (s.view === 'wall') {
      if (!clues.length) return 'replay'
      return clues.find(k => !s.clues.includes(k)) || (!s.replayed ? 'replay' : s.solved ? 'desk' : 'solve')
    }
    return steps.length ? 'replay' : 'finding'
  }
  function trayFor() {
    if (s.view === 'office') {
      if (D.wall && D.proven) return s.solved ? btn('desk', 'Open the case file', 'folder') : btn('wall', 'Investigate ' + h(D.name), 'search')
      if (D.wall) return btn('wall', 'Look at what we ran', 'search')
      return btn('desk', D.stopped ? 'See why it stopped' : 'Read the finding', 'folder')
    }
    if (s.view === 'wall') return btn('office', 'Office', 'back') + (steps.length ? btn('replay', 'Replay', 'play') : '') + btn('desk', 'Case file', 'folder')
    return btn('office', 'Office', 'back') + (D.wall ? btn('wall', 'Wall', 'search') : '') + (steps.length ? btn('replay', 'Replay', 'play') : '') + btn('dossier', 'Read the case file', 'folder', 'narrow')
  }
  function render(animate = false) {
    all('[data-view]').forEach(el => { el.hidden = el.dataset.view !== s.view })
    q('.vfx').hidden = s.view !== 'office' || still
    const web = q('.web')
    if (web) web.toggleAttribute('hidden', s.view !== 'wall' || !s.solved)
    const key = keyOf()
    points.innerHTML = (areas[s.view] || []).map(([k, t, x, y, w, hh, cls, px, py]) => {
      const tack = px != null && py != null
      const style = `--x:${num(x)}%;--y:${num(y)}%;--w:${num(w)}%;--h:${num(hh)}%` + (tack ? `;--px:${num(px)}%;--py:${num(py)}%` : '')
      return `<button aria-label="${h(t)}" type="button" data-do="${h(k)}" class="hot ${h(cls || '')} ${tack ? 'tack' : ''} ${key === k ? 'key' : ''} ${s.clues.includes(k) ? 'found' : ''}" style="${style}"><i class="pin"></i><span class="tip">${h(t)}</span></button>`
    }).join('')
    tray.innerHTML = trayFor()
    if (animate && !still) { scene.classList.remove('reveal'); void scene.offsetWidth; scene.classList.add('reveal') }
    footer()
  }
  function stop() { speech.hidden = true }
  function close(go) {
    stop(); current = ''; layer.hidden = true; scene.inert = false; paper.innerHTML = ''
    if (go) s.view = go
    render(!!go)
    if (!go && last) all('.scene button').find(b => b.dataset.do === last)?.focus({ preventScroll: true })
    if (go) q('.under button')?.focus({ preventScroll: true })
  }
  /** `title` and `content` are HTML: callers escape data. */
  function modal(title, content, dark = false, focus = true) {
    const prev = paper.querySelector('button:focus')?.dataset.do
    scene.inert = true; layer.hidden = false
    paper.className = 'file' + (dark ? ' dark' : '')
    paper.innerHTML = `<header><h2 id="mcTopic">${title}</h2>${btn('close', icon('exit'), '', 'exit')}</header>${content}`
    q('.exit').setAttribute('aria-label', 'Close detail')
    if (focus) q('.exit').focus({ preventScroll: true })
    else (all('.file button').find(b => b.dataset.do === prev) || q('.exit')).focus({ preventScroll: true })
    footer()
  }
  /** One order as entries: short names, the victim marked with its recorded result; long orders counted. */
  function orderLines(row) {
    const names = row.names || [], v = row.victimAt
    const line = i => `<div class="entry${i === v ? ' victim' : ''}">${code(names[i])}${i === v ? samp(row) : ''}</div>`
    if (names.length <= 5) return names.map((_, i) => line(i)).join('')
    return [0, 1, 2].map(line).join('') + entry('…', 'and ' + h(names.length - 4) + ' more tests') + line(names.length - 1)
  }
  function observation(row) {
    const long = (row.full || []).length > 3
      ? `<details><summary>Show all ${h(row.full.length)} tests</summary><ol class="ids">${row.full.map((t, i) => `<li>${i === row.victimAt ? `<mark>${h(t)}</mark>` : h(t)}</li>`).join('')}</ol></details>`
      : ''
    return `<div class="obs"><strong>${h(row.label)}</strong>${samp(row)}<span class="names">${h(row.say)}</span>${long}</div>`
  }
  function technical() {
    const parts = [`<p>Raw verdict: ${code(D.token || 'missing')}</p>`]
    for (const raw of D.raw || []) parts.push(`<pre>${h(raw)}</pre>`)
    if (D.notes?.length) parts.push(`<ul class="facts">${D.notes.map(n => `<li>${h(n)}</li>`).join('')}</ul>`)
    if (D.leakToken) parts.push(`<p>Raw leak classification: ${code(D.leakToken)}</p>`)
    return `<details><summary>Technical details</summary>${parts.join('')}</details>`
  }
  function play(focus = true) {
    const st = steps[step], row = rows[st.row]
    if (step === steps.length - 1) s.replayed = true
    const swap = D.swap && (st.row === D.swap[0] || st.row === D.swap[1])
    const swapLabel = st.row === D.swap?.[0] ? 'Failing test first' : 'Breaking test first'
    const forward = step < steps.length - 1 ? ['next', 'Next step', 'next'] : clues.length && !s.solved ? ['solve', 'Name the cause'] : ['rows', 'Everything we ran']
    modal('Replay what we ran', `<small>Recorded results for ${h(D.name)}. No tests run on this page.</small><small><strong>${h(st.label)}</strong></small>${orderLines(row)}<p aria-live="polite">${h(st.say)}</p><div class="slip"><b class="${h(row.tone)}">${h(row.result)}</b>Step ${step + 1} of ${steps.length}</div>${actions(forward, step > 0 && ['prev', 'Previous', 'back'], swap && ['swap', swapLabel, 'flip'])}`, true, focus)
  }
  function open(k) {
    stop(); current = k
    if (clues.includes(k) && !s.clues.includes(k)) s.clues.push(k)
    switch (k) {
      case 'guide': {
        const items = []
        if (D.wall) items.push(['wall', clues.length ? 'Evidence wall · ' + s.clues.length + ' of ' + clues.length + ' clues found' : 'Evidence wall · What we ran'])
        if (steps.length) items.push(['replay', 'Replay what we ran · ' + steps.length + (steps.length === 1 ? ' step' : ' steps')])
        if (clues.length) items.push(['solve', s.solved ? 'Cause found' : 'Name the cause'])
        items.push(['desk', 'Desk · Case file'], ['finding', 'Finding · ' + D.label])
        if (D.reasons?.length) items.push(['phone', 'Telephone · Reasons'])
        items.push(['clock', 'Clock · Night totals'], ['archive', 'Cabinet · All cases'], ['door', 'Door · Back to the Gazette'])
        modal(h(D.name), `<small>${h(D.trail)}</small><p>${h(D.explainer)}</p>${list(items)}`, true); break
      }
      case 'suspect':
        modal(h(D.culprits.length > 1 ? 'The tests that break it' : 'The test that breaks it'), D.culprits.map(c => code(c.short)).join(' ') + `<small>${D.culprits.map(c => h(c.full)).join('<br>')}</small><p>${h(text.suspect)}</p>${D.accomplices ? `<small>${h(D.accomplices)} other ${D.accomplices === 1 ? 'test also breaks' : 'tests also break'} ${h(D.victim.short)}.</small>` : ''}${actions(['order', 'Look at the order', 'search'], ['victim', 'Look at the failing test'])}`); break
      case 'victim':
        modal('The failing test', `${code(D.victim.short)}<small>${h(D.victim.full)}</small><p>${h(text.victim)}</p>${actions(['suspect', 'Look at the test that breaks it', 'search'], steps.length && ['replay', 'Replay what we ran'])}`); break
      case 'order':
        modal(h(text.orderTitle), `${(D.proofRows || []).map(i => `<div class="entry"><span>${h(rows[i].say)}</span></div>`).join('')}<p>${h(text.order)}</p>${D.leak ? `<small>${h(D.leak)}</small>` : ''}${actions(['replay', 'Replay what we ran', 'play'], clues.length && ['solve', 'Name the cause'])}`); break
      case 'rows':
        modal(h('Everything we ran · ' + rows.length + (rows.length === 1 ? ' run' : ' runs')), `<small>Recorded results. No tests run on this page.</small>${rows.map(observation).join('')}${actions(steps.length && ['replay', 'Replay what we ran', 'play'], ['desk', 'Case file'])}`, true); break
      case 'observed':
        modal('Tests we watched', `<small>Tests from the recorded runs. No single test was proven to cause the failure.</small>${(D.observed || []).map(t => `<div class="entry">${code(t)}</div>`).join('')}${actions(['rows', 'Everything we ran', 'search'])}`, true); break
      case 'unresolved':
        modal('Not proven', `<p>${h(D.explanation)}</p><p>${h(text.unresolved)}</p>${actions(steps.length && ['replay', 'Replay what we ran', 'play'], ['rows', 'Everything we ran'])}`); break
      case 'solve': case 'wrong': case 'right':
        if (k === 'right') s.solved = true
        if (s.solved) modal('Cause found', `${D.culprits.map(c => code(c.short)).join(' ')}<p>${h(text.solved)}</p>${actions(['desk', 'Open the case file', 'folder'], D.repair?.attempts && ['repair', 'See the fix'])}`)
        else modal('Which test breaks it?', `<p>${h(k === 'wrong' ? text.wrong : text.ask)}</p>${list([['right', D.culprits.map(c => c.short).join(' + ')], ['wrong', D.victim.short]])}${actions(steps.length && ['replay', 'Replay what we ran', 'play'], ['wall', 'Back to the clues'])}`)
        break
      case 'replay': step = 0; if (steps.length) play(); else close(); break
      case 'finding': case 'phone':
        modal(h(k === 'phone' ? 'Reasons' : D.label), `${k === 'finding' ? `<p>${h(D.explanation)}</p>${D.sentence ? `<p>${h(D.sentence)}</p>` : ''}` : '<small>From the night’s record</small>'}${D.reasons?.length ? `<ul class="facts">${D.reasons.map(t => `<li>${h(t)}</li>`).join('')}</ul>` : ''}${D.leak ? `<p>${h(D.leak)}</p>` : ''}${technical()}${actions(['desk', 'Case file', 'folder'])}`, k === 'phone'); break
      case 'verdict':
        modal(h(D.label), `<p>${h(D.explanation)}</p>${technical()}`); break
      case 'clock':
        modal('Night totals', `<small>Totals for the whole night, not just this case.</small>${(D.ledger || []).map(([a, b]) => entry(a, h(b))).join('')}${actions(['window', 'Night overview'])}`, true); break
      case 'window':
        modal('Night overview', `<small>${h(D.nightLong)}</small>${(D.overview || []).map(([a, b]) => entry(a, h(b))).join('')}${actions(['door', 'Open the Gazette', 'next'])}`, true); break
      case 'repair': case 'lamp': {
        const rp = D.repair || {}
        modal('The fix', `<p>${h(rp.line)}</p>${(rp.checks || []).map(c => entry(c.label, `<span class="${c.pass ? 'pass' : 'fail'}">${c.pass ? '✓ Passed' : '× Failed'}</span> ${c.pass ? '' : h(c.short)} <small><code>${h(c.name)}</code></small>`)).join('')}${D.pr ? `<p>Pull request #${h(D.pr.number)} · ${h(D.gate)}</p>` : ''}${actions(D.patch && ['patch', 'View the patch'], D.sonar && ['gate', 'SonarQube review'], D.pr && ['review', 'Pull request'])}`, true); break
      }
      case 'patch':
        modal('The fix as a patch', `<small>The patch from the last fix attempt.</small><pre>${String(D.patch || '').split('\n').map(l => { const c = l.startsWith('+') && !l.startsWith('+++') ? 'pass' : l.startsWith('-') && !l.startsWith('---') ? 'fail' : ''; return c ? `<span class="${c}">${h(l)}</span>` : h(l) }).join('\n')}</pre>${actions(['repair', 'The fix'])}`, true); break
      case 'gate':
        modal('SonarQube review', `${entry('Review', h(D.gate))}<div class="row">${ext(D.sonar, 'Open the SonarQube review')}</div>`); break
      case 'review':
        modal(h('Pull request #' + D.pr.number), `${entry('Review', h(D.gate))}<div class="row">${ext(D.pr.url, 'Open pull request #' + D.pr.number)}</div><small>Approve or reject it from the Gazette’s Discord or Slack message.</small>`); break
      case 'min':
        modal('Narrowing the suspects', `<p>${h(D.shrinkLine)}</p>${(D.shrink || []).map((n, i) => entry(i ? 'Round ' + i : 'Start', h(n) + (n === 1 ? ' suspect' : ' suspects'))).join('')}<small>From the night’s recorded test runs.</small>${actions(steps.length && ['replay', 'Replay the record', 'play'])}`); break
      case 'dossier':
        modal(h('Case ' + D.name), D.dossier || '', false); break
    }
  }
  function act(k) {
    if (k === 'audio') { audio(); return }
    if (k === 'marks') { s.marks = !s.marks; footer(); return }
    tone(690, 0.065, 0.025, 220)
    if (k === 'close') close()
    else if (Object.hasOwn(areas, k)) close(k)
    else if (k === 'door') location.href = D.links.gazette
    else if (k === 'archive') location.href = D.links.register
    else if (k === 'cat') {
      catCount++; say(['Prrr.', 'The paperwork’s on the desk.', 'I was on this shelf the whole time.', 'Mrrp. The clock keeps the night’s totals.'][(catCount - 1) % 4]); tone(95, 0.65, 0.14, 52)
    }
    else if (k === 'coffee') say('Cold since midnight. The trail is still warm.')
    else if (k === 'guide') { if (current === 'guide') close(); else open('guide') }
    else if (k === 'next' || k === 'prev') { step = Math.max(0, Math.min(steps.length - 1, step + (k === 'next' ? 1 : -1))); play(false) }
    else if (k === 'swap') { const target = steps[step].row === D.swap[0] ? D.swap[1] : D.swap[0]; step = Math.max(0, steps.findIndex(x => x.row === target)); play(false) }
    else open(k)
  }
  r.addEventListener('click', e => {
    const b = e.target.closest('button[data-do]')
    if (b) { if (!current) last = b.dataset.do; act(b.dataset.do) }
    else if (e.target === layer) act('close')
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (current || s.view !== 'office')) { e.preventDefault(); act(current ? 'close' : 'office') }
  })
  document.addEventListener('visibilitychange', () => { if (document.hidden && sound) audio(false) })
  addEventListener('pagehide', () => { if (sound) audio(false) })
  render()
})()
