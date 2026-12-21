'use strict';

(() => {
  // The pages, in printed folio order, are written into #paper-pages when the site is built.
  const pages = JSON.parse(document.getElementById('paper-pages').textContent);

  const track = document.querySelector('.paper-track');
  const pin = track.querySelector('.paper-pin');
  const stack = track.querySelector('.stack');
  const cast = stack.querySelector('.cast div');
  const hint = stack.querySelector('.turn-hint');
  const markers = track.querySelector('.folios');
  const open = track.querySelector('.reader-open');
  const last = pages.length - 1;
  const leaves = new Map();
  let current = -1, top = -1, frame = 0, near = false;

  track.style.setProperty('--turns', last);
  track.classList.toggle('has-turns', last > 0);
  const back = stack.querySelector('.verso').cloneNode(true);
  back.classList.add('reverse');
  back.setAttribute('aria-hidden', 'true');
  const backWash = document.createElement('div');
  backWash.className = 'wash';
  back.append(backWash);
  stack.append(back);

  // Keep the original edition untouched. Remove the desk around each printed sheet
  // and extend short reports down to the bottom of the preview.
  function makeLeaf(i) {
    const face = document.createElement('div');
    face.className = 'leaf';
    face.inert = true;
    face.setAttribute('aria-hidden', 'true');
    const preview = document.createElement('iframe');
    preview.title = 'The Night Shift Gazette, page ' + pages[i].label;
    preview.tabIndex = -1;
    preview.setAttribute('scrolling', 'no');
    preview.addEventListener('load', () => {
      const doc = preview.contentDocument;
      if (!doc?.head) return;
      const style = doc.createElement('style');
      style.textContent = `
        html,body {overflow:clip;background:#f8f5ec;padding:0;margin:0}
        .sheet {width:100%;min-height:100vh;box-shadow:none}
        .sheet, .sheet * {--blue:var(--ink);font-style:normal}
        .sheet a {text-decoration:none}
        .sheet .copy p:first-child:first-letter {color:var(--ink)}
      `;
      doc.head.append(style);
      doc.body.inert = true;
    }, {once:true});
    preview.src = pages[i].url;
    const wash = document.createElement('div');
    wash.className = 'wash';
    face.append(preview, wash);
    stack.append(face);
    leaves.set(i, {face, wash});
  }

  function select(i) {
    if (i === current) return;
    buttons[current]?.removeAttribute('aria-current');
    current = i;
    buttons[i].setAttribute('aria-current', 'page');
    open.href = pages[i].url;
    open.setAttribute('aria-label', 'Open this page, ' + pages[i].label + ', in a new tab');
    // Evict first, including on a direct jump. Never reparent a live iframe.
    for (const [index, leaf] of leaves) {
      if (Math.abs(index - i) > 1) {
        leaf.face.remove();
        leaves.delete(index);
      }
    }
    for (const index of [i, i + 1, i - 1]) {
      if (pages[index] && !leaves.has(index)) makeLeaf(index);
    }
    top = -1;
  }

  function draw(position) {
    const base = Math.floor(position);
    // Leave a little flat paper either side of each turn for reading.
    const t = clamp((position - base - .14) / .72);
    const index = t === 1 ? base + 1 : base;
    const turning = t > 0 && t < 1;
    select(Math.round(position));
    if (top !== index) {
      top = index;
      for (const [i, {face, wash}] of leaves) {
        face.className = 'leaf' + (i === top ? ' top' : i === top + 1 ? ' under' : '');
        if (i !== top) {
          face.style.transform = 'none';
          wash.style.opacity = 0;
        }
      }
    }

    const {face, wash} = leaves.get(index);
    if (!turning) {
      face.style.transform = back.style.transform = cast.style.transform = 'none';
      back.style.opacity = backWash.style.opacity = wash.style.opacity = cast.style.opacity = 0;
      return;
    }

    // Both faces share one hinge. The reverse lands on an identical printed verso.
    const angle = 180 * t;
    const lift = Math.sin(Math.PI * t);
    face.style.transform = 'rotateY(' + -angle + 'deg)';
    back.style.transform = 'rotateY(' + (180 - angle) + 'deg)';
    back.style.opacity = 1;
    wash.style.opacity = backWash.style.opacity = lift;
    cast.style.opacity = .86 * lift;
    cast.style.transform = 'translateX(' + Math.max(0, Math.cos(Math.PI * t) * 91 - 14 * lift) + '%)';
  }

  function jump(i) {
    if (!still() && last) {
      const y = scrollY + track.getBoundingClientRect().top + i * (track.offsetHeight - pin.offsetHeight) / last;
      if (lenis) lenis.scrollTo(y, {immediate:true, force:true});
      else window.scrollTo(0, y);
    }
    draw(i);
  }

  const buttons = pages.map(({label}, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-label', 'Page ' + label);
    button.addEventListener('click', () => jump(i));
    button.addEventListener('keydown', e => {
      const target = {ArrowLeft:Math.max(0, i - 1), ArrowRight:Math.min(last, i + 1), Home:0, End:last}[e.key];
      if (!Number.isInteger(target)) return;
      e.preventDefault();
      buttons[target].focus({preventScroll:true});
      jump(target);
    });
    markers.append(button);
    return button;
  });

  function sync() {
    frame = 0;
    if (!near) return;
    if (still() || !last) return draw(Math.max(0, current));
    const bounds = track.getBoundingClientRect();
    const distance = bounds.height - pin.getBoundingClientRect().height;
    draw(distance > 0 ? last * clamp(-bounds.top / distance) : 0);
  }

  function schedule() {
    if (near && !frame) frame = requestAnimationFrame(sync);
  }

  function updateMode() {
    const text = !last ? '' : still() ? 'Choose a page below.' : 'Scroll to turn the page ↓';
    hint.textContent = back.querySelector('.turn-hint').textContent = text;
    schedule();
  }
  updateMode();
  quiet.addEventListener('change', updateMode);
  window.addEventListener('scroll', () => { if (!still() && last) schedule(); }, {passive:true});
  new ResizeObserver(schedule).observe(document.body);
  new ResizeObserver(schedule).observe(track);
  new IntersectionObserver(([entry]) => {
    near = entry.isIntersecting;
    schedule();
  }, {rootMargin:'100% 0px'}).observe(track);
})();
