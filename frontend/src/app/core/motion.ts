// ลูกเล่นการเคลื่อนไหวทั้งเว็บ เช่น กล่องค่อยๆ โผล่ตอนเลื่อนจอ และคลื่นตอนกดปุ่ม
// เรียกครั้งเดียวตอนเปิดแอป

const REVEAL_SELECTOR = '.card, .kpi, .page-head';
const RIPPLE_SELECTOR = '.btn, .nav a, .tabs button, .nav-toggle';

export function startMotionEffects(): void {
  if (typeof window === 'undefined') return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  setupTopbarShadow();
  if (reduceMotion) return;

  setupRipple();
  setupScrollReveal();
}

// ใส่เงาให้แถบด้านบนเมื่อเลื่อนจอลงมา
function setupTopbarShadow(): void {
  let ticking = false;
  const update = () => {
    document.body.classList.toggle('is-scrolled', window.scrollY > 4);
    ticking = false;
  };
  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    },
    { passive: true },
  );
  update();
}

// วงคลื่นจางๆ ออกจากจุดที่กดบนปุ่ม
function setupRipple(): void {
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(RIPPLE_SELECTOR);
      if (!target || (target as HTMLButtonElement).disabled) return;

      const rect = target.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 2;
      const ripple = document.createElement('span');
      ripple.className = 'ripple';
      ripple.style.width = ripple.style.height = `${size}px`;
      ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
      target.appendChild(ripple);
      ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    },
    { passive: true },
  );
}

// กล่องต่างๆ ค่อยๆ ลอยขึ้นมาเมื่อเลื่อนมาเห็น
// กล่องที่โผล่พร้อมกันจะไล่ทีละกล่องเล็กน้อย
function setupScrollReveal(): void {
  if (!('IntersectionObserver' in window)) return;

  let batchIndex = 0;
  let batchTimer = 0;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        el.style.setProperty('--reveal-delay', `${Math.min(batchIndex, 8) * 50}ms`);
        el.classList.add('is-visible');
        observer.unobserve(el);
        batchIndex++;
      }
      clearTimeout(batchTimer);
      batchTimer = window.setTimeout(() => (batchIndex = 0), 120);
    },
    { threshold: 0.08, rootMargin: '0px 0px -24px 0px' },
  );

  const register = (root: ParentNode) => {
    root.querySelectorAll<HTMLElement>(REVEAL_SELECTOR).forEach((el) => {
      if (el.classList.contains('reveal') || el.closest('.modal')) return;
      el.classList.add('reveal');
      observer.observe(el);
    });
  };

  register(document);
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (node.matches(REVEAL_SELECTOR)) register(node.parentElement ?? document);
        else register(node);
      });
    }
  }).observe(document.body, { childList: true, subtree: true });
}
