import { bottlePose, bottleStopAngle } from './product-poses.js';
import { productOrderUrl } from './product-order.js';

document.documentElement.dataset.js = "true";

const mobile = matchMedia("(max-width: 51rem)");
const compactRenderer = matchMedia("(max-width: 51rem), (pointer: coarse)").matches;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const motionAllowed = () => !reducedMotion.matches;

const menuToggle = document.querySelector(".menu-toggle");
const navigation = document.querySelector(".topnav");

function setMenu(open) {
  navigation.dataset.open = open;
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.setAttribute("aria-label", open ? "Fechar menu" : "Abrir menu");
}

menuToggle.addEventListener("click", () => setMenu(navigation.dataset.open !== "true"));
navigation.addEventListener("click", (event) => {
  if (event.target.closest("a")) setMenu(false);
});
document.addEventListener("click", (event) => {
  if (navigation.dataset.open === "true" && !event.target.closest(".topbar-inner")) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && navigation.dataset.open === "true") {
    setMenu(false);
    menuToggle.focus();
  }
});

const journey = document.querySelector("[data-journey]");
const product = document.querySelector("[data-product]");
const canvas = product.querySelector(".product-canvas");
const stage = journey.querySelector(".product-stage");
const productTrack = stage.parentElement;
const productImage = product.querySelector(".product-image");
const handoff = document.querySelector(".handoff");
const stops = Array.from(journey.querySelectorAll("[data-product-stop]"));
const sequenceView = product.querySelector(".product-sequence");
let travel;
let frame = 0;
let measureFrame = 0;
let model = null;
let sequence = null;
let modelLoading = false;
let lastPosition;
let lastLanding;
let lastContact;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const mix = (from, to, amount) => from + (to - from) * amount;

if (compactRenderer) journey.dataset.compact = "";

function measureTravel() {
  if (!motionAllowed()) {
    travel = null;
    return;
  }

  const box = journey.getBoundingClientRect();
  const height = stage.offsetHeight;
  const bottleHeight = productImage.offsetHeight;
  const onMobile = mobile.matches;
  const points = stops.map((stop, index) => {
    const location = stop.getBoundingClientRect();
    const settings = stop.dataset;
    const onPalm = stop.hasAttribute("data-palm");
    const scale = onPalm ? handoff.clientWidth * .093 / product.offsetWidth : Number(onMobile ? settings.mobileScale : settings.scale);
    const padding = onPalm ? bottleHeight * scale * .512 : 0;
    const pageY = location.top - box.top - padding;
    const y = index === 0 ? location.top - box.top : height * Number(onMobile ? settings.mobileScreenY : settings.screenY);
    return {
      at: index === 0 ? 0 : Math.max(1, pageY - y),
      x: location.left - box.left,
      y,
      pageY,
      angle: bottleStopAngle(index, onMobile),
      scale,
    };
  });

  const top = box.top + scrollY;
  const landingAt = points.at(-1).at;
  // Let the browser hold the compact stage steady during momentum scrolling,
  // then release it at the exact document position of the handoff.
  if (compactRenderer) productTrack.style.blockSize = `${landingAt + height}px`;
  travel = {
    top, height, points, onMobile,
    viewportWidth: innerWidth,
    end: top + landingAt + height,
    stickyEnd: compactRenderer ? landingAt : box.height - height,
  };
  lastPosition = undefined;
  queueFrame();
}

function queueMeasure() {
  if (measureFrame) return;
  measureFrame = requestAnimationFrame(() => {
    measureFrame = 0;
    measureTravel();
  });
}

function drawProduct(timestamp) {
  frame = 0;
  if (!travel) return;
  const { top, height, points, onMobile, stickyEnd } = travel;
  const offset = Math.max(0, scrollY - top);
  const last = points.at(-1);
  if (offset > last.at + height) return;
  const position = compactRenderer ? Math.min(offset, last.at) : offset;

  const idle = compactRenderer || onMobile || sequence ? 0 : clamp(1 - position / 170, 0, 1);
  if (!idle && position === lastPosition) return;
  lastPosition = position;

  const finalStep = points.length - 2;
  let index = 0;
  while (index < finalStep && position >= points[index + 1].at) index += 1;
  const from = points[index];
  const to = points[index + 1];
  const progress = clamp((position - from.at) / (to.at - from.at), 0, 1);
  const ease = progress * progress * (3 - 2 * progress);
  const arc = progress > 0 && progress < 1 ? Math.sin(progress * Math.PI) : 0;
  const initialFall = index === 0 ? .13 : .15;
  const floating = idle ? Math.sin(timestamp / 1120) * idle : 0;
  const fall = arc * height * (onMobile ? .09 : initialFall) - floating * 8;
  const fromTop = Math.min(0, stickyEnd - position);
  const bottleY = position >= last.at ? last.pageY - position : mix(from.y, to.y, ease) + fall;
  const angle = mix(from.angle, to.angle, ease);
  const landing = index === finalStep ? ease : 0;
  const contact = index === finalStep ? clamp((progress - .78) / .22, 0, 1) : 0;

  const x = mix(from.x, to.x, ease).toFixed(2);
  const y = (bottleY - fromTop).toFixed(2);
  const scale = (mix(from.scale, to.scale, ease) + arc * (index === finalStep ? 0 : .06)).toFixed(4);
  product.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${scale})`;
  if (landing !== lastLanding) {
    product.style.setProperty("--shadow-opacity", (1 - landing).toFixed(3));
    if (!compactRenderer) {
      product.style.setProperty("--shadow-distance", `${mix(22, 2, landing).toFixed(2)}px`);
      product.style.setProperty("--shadow-blur", `${mix(22, 3, landing).toFixed(2)}px`);
    }
    lastLanding = landing;
  }
  if (contact !== lastContact) {
    handoff.style.setProperty("--contact", (contact * contact).toFixed(3));
    lastContact = contact;
  }

  if (sequence?.draw(index, progress)) {
    if (product.dataset.renderer !== "sequence") product.dataset.renderer = "sequence";
  } else if (model) {
    const pose = bottlePose(index, progress, onMobile);
    pose.yaw += floating * 7;
    if (idle) pose.pitch += Math.cos(timestamp / 1530) * idle * 4;
    model.draw(pose);
  } else {
    if (product.dataset.renderer === "sequence") delete product.dataset.renderer;
    const direction = Math.sign(to.x - from.x);
    const tumble = arc * (onMobile ? 19 : index === 1 ? 74 : 36) * direction;
    product.style.setProperty("--tilt", `${(angle + tumble).toFixed(2)}deg`);
    product.style.setProperty("--yaw", `${(arc * direction * (onMobile ? 29 : 52)).toFixed(2)}deg`);
  }
  if (idle) queueFrame();
}

function queueFrame() {
  if (!frame && travel && !document.hidden && scrollY <= travel.end) {
    frame = requestAnimationFrame(drawProduct);
  }
}

async function useProductSequence() {
  const { createProductSequence } = await import("./product-sequence.js");
  const refresh = () => {
    lastPosition = undefined;
    queueFrame();
  };
  sequence = createProductSequence(sequenceView, refresh);
  refresh();
}

async function loadBottleModel() {
  if (!motionAllowed() || model || sequence || modelLoading) return;
  modelLoading = true;
  try {
    if (compactRenderer) {
      await useProductSequence();
      return;
    }

    const logo = product.querySelector(".product-print img");
    const [{ createBottleScene }] = await Promise.all([import("./product-3d.js"), logo.decode()]);
    const renderer = createBottleScene(canvas, logo);

    const resize = () => {
      renderer.resize(canvas.clientWidth, canvas.clientHeight);
      lastPosition = undefined;
      queueFrame();
    };
    model = renderer;
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    product.dataset.renderer = "webgl";
    canvas.addEventListener("webglcontextlost", () => {
      resizeObserver.disconnect();
      delete product.dataset.renderer;
      model = null;
      lastPosition = undefined;
      queueFrame();
      useProductSequence().catch(() => {});
    }, { once: true });
  } catch {
    if (!compactRenderer) await useProductSequence().catch(() => {});
  } finally {
    modelLoading = false;
  }
}

function updateMotion() {
  const moving = motionAllowed();
  document.documentElement.dataset.moving = String(moving);
  journey.dataset.motion = String(moving);
  if (!moving) product.style.removeProperty("transform");
  measureTravel();
  loadBottleModel();
}

updateMotion();
addEventListener("scroll", queueFrame, { passive: true });
addEventListener("resize", () => {
  // Compact layouts use stable viewport units. Address-bar movement alone
  // cannot change their geometry or interrupt the current scroll frame.
  if (!compactRenderer || innerWidth !== travel?.viewportWidth) queueMeasure();
}, { passive: true });
reducedMotion.addEventListener("change", updateMotion);
document.addEventListener("visibilitychange", queueFrame);
document.fonts.ready.then(queueMeasure);
const travelObserver = new ResizeObserver(queueMeasure);
travelObserver.observe(journey);
travelObserver.observe(handoff);
travelObserver.observe(stage);

const revealObserver = new IntersectionObserver((entries, observer) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    if (motionAllowed()) entry.target.dataset.entered = "true";
    observer.unobserve(entry.target);
  }
}, { threshold: .18 });

for (const section of document.querySelectorAll(".process-scene, .about, .catalog, .faq, .visit")) {
  revealObserver.observe(section);
}

const categoryNames = { cosmeticos: "Cosméticos", higiene: "Higiene pessoal", perfumaria: "Perfumaria" };
const catalogGrid = document.querySelector("[data-catalog-grid]");
const catalogStatus = document.querySelector("[data-catalog-status]");
const catalogOrder = document.querySelector("#catalog-order");
const catalogNavigation = document.querySelector(".catalog-navigation");
const catalogPrevious = document.querySelector("[data-catalog-previous]");
const catalogNext = document.querySelector("[data-catalog-next]");
const catalogCarousel = matchMedia("(max-width: 42rem)");

function connectCategoryFilter(onChange) {
  const trigger = document.querySelector("#catalog-category");
  const value = trigger.querySelector(".category-filter-value");
  const menu = document.querySelector("#catalog-category-options");
  const options = Array.from(menu.children);
  let selected = 0;
  let active = 0;
  let search = "";
  let lastKey = 0;

  function activate(index) {
    options[active].removeAttribute("data-active");
    active = Math.min(options.length - 1, Math.max(0, index));
    const option = options[active];
    option.dataset.active = "";
    trigger.setAttribute("aria-activedescendant", option.id);
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    const bottom = option.offsetTop + option.offsetHeight;
    if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }

  function open() {
    menu.hidden = false;
    menu.scrollTop = 0;
    trigger.setAttribute("aria-expanded", "true");
    trigger.focus({ preventScroll: true });
    activate(selected);
  }

  function close() {
    if (menu.hidden) return;
    options[active].removeAttribute("data-active");
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
    search = "";
  }

  function choose(index) {
    close();
    if (index === selected) return;
    options[selected].setAttribute("aria-selected", "false");
    selected = index;
    const option = options[selected];
    option.setAttribute("aria-selected", "true");
    value.textContent = option.textContent;
    onChange(option.dataset.category);
  }

  trigger.addEventListener("click", () => {
    if (menu.hidden) open();
    else close();
  });

  menu.addEventListener("click", (event) => {
    const index = options.indexOf(event.target.closest("[role='option']"));
    if (index < 0) return;
    choose(index);
    trigger.focus({ preventScroll: true });
  });

  document.addEventListener("pointerdown", (event) => {
    if (!trigger.parentElement.contains(event.target)) close();
  });
  trigger.addEventListener("blur", (event) => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) close();
  });

  const comparable = (text) => text.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "");
  trigger.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.isComposing) return;
    const key = event.key;
    if (key === "Tab") {
      if (!menu.hidden) choose(active);
      return;
    }
    if (key === "Escape") {
      if (!menu.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
      return;
    }
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (event.repeat) return;
      if (menu.hidden) open();
      else choose(active);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown"].includes(key)) {
      event.preventDefault();
      const wasOpen = !menu.hidden;
      if (!wasOpen) open();
      if (key === "Home" || key === "PageUp") activate(0);
      else if (key === "End" || key === "PageDown") activate(options.length - 1);
      else if (wasOpen) activate(active + (key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (event.altKey || key.length !== 1) return;
    event.preventDefault();
    if (menu.hidden) open();
    const now = performance.now();
    const letter = comparable(key);
    search = now - lastKey > 650 || search === letter ? letter : search + letter;
    lastKey = now;
    const index = options.findIndex((option) => comparable(option.textContent).startsWith(search));
    if (index >= 0) activate(index);
  });
}

function syncCatalogNavigation() {
  const end = catalogGrid.scrollWidth - catalogGrid.clientWidth;
  catalogNavigation.hidden = !catalogCarousel.matches || end <= 1;
  catalogPrevious.setAttribute("aria-disabled", String(catalogGrid.scrollLeft <= 1));
  catalogNext.setAttribute("aria-disabled", String(catalogGrid.scrollLeft >= end - 1));
}

function stepCatalog(direction) {
  const end = catalogGrid.scrollWidth - catalogGrid.clientWidth;
  const current = catalogGrid.scrollLeft;
  const stops = Array.from(catalogGrid.children, (card) => Math.min(end, card.offsetLeft));
  const target = direction > 0 ? stops.find((point) => point > current + 1) :
    stops.findLast((point) => point < current - 1);
  if (target !== undefined) {
    catalogGrid.scrollTo({ left: target, behavior: motionAllowed() ? "smooth" : "auto" });
  }
}

catalogPrevious.addEventListener("click", () => stepCatalog(-1));
catalogNext.addEventListener("click", () => stepCatalog(1));
catalogGrid.addEventListener("scroll", syncCatalogNavigation, { passive: true });
new ResizeObserver(syncCatalogNavigation).observe(catalogGrid);
catalogCarousel.addEventListener("change", syncCatalogNavigation);

function renderCatalog(products, whatsapp, category = "") {
  const visible = products.filter((product) => !category || product.category === category);
  catalogStatus.textContent = visible.length ? `${visible.length} ${visible.length === 1 ? "item" : "itens"}` : "Nenhum item nessa categoria.";

  const cards = visible.map((item) => {
    const article = document.createElement("article");
    article.className = "catalog-card";

    const picture = document.createElement("div");
    picture.className = "catalog-card-image";
    const image = document.createElement("img");
    const hasImage = /^\/(?:media|assets)\/[a-zA-Z0-9._/-]+\.(?:webp|png|jpg|jpeg)$/i.test(item.image || "");
    image.src = hasImage ? item.image : "assets/icone.webp";
    if (!hasImage) image.dataset.placeholder = "";
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    picture.append(image);
    if (item.status === "preview") {
      const badge = document.createElement("span");
      badge.className = "catalog-card-preview";
      badge.textContent = "Arte de teste";
      picture.append(badge);
    }

    const body = document.createElement("div");
    body.className = "catalog-card-body";
    const metadata = document.createElement("p");
    metadata.className = "catalog-card-meta";
    metadata.textContent = [categoryNames[item.category], item.brand, item.size].filter(Boolean).join(" · ");
    const title = document.createElement("h3");
    title.textContent = item.name;
    const description = document.createElement("p");
    description.className = "catalog-card-description";
    description.textContent = item.description;
    body.append(metadata, title, description);

    const orderUrl = productOrderUrl(whatsapp, item);
    if (orderUrl) {
      const order = catalogOrder.content.firstElementChild.cloneNode(true);
      order.href = orderUrl;
      order.setAttribute("aria-label", "Pedir " + item.name + " pelo WhatsApp");
      body.append(order);
    }

    article.append(picture, body);
    return article;
  });
  catalogGrid.replaceChildren(...cards);
  catalogGrid.scrollLeft = 0;
  syncCatalogNavigation();
}

function updateSiteSettings(settings) {
  for (const field of document.querySelectorAll("[data-site]")) {
    const value = settings[field.dataset.site];
    if (typeof value !== "string") continue;
    if (value || field.hidden) field.textContent = value;
    if (field.matches(".hours, .notice")) field.hidden = !value;
  }

  if (settings.whatsapp === "") {
    for (const link of document.querySelectorAll('a[href^="https://wa.me/"], a[href^="tel:"]')) link.hidden = true;
    return;
  }
  if (!/^55\d{10,11}$/.test(settings.whatsapp)) return;
  for (const link of document.querySelectorAll('a[href^="https://wa.me/"]')) {
    link.href = `https://wa.me/${settings.whatsapp}`;
  }
  const phone = document.querySelector('a[href^="tel:"]');
  const parts = settings.whatsapp.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  phone.href = `tel:+${settings.whatsapp}`;
  phone.textContent = `(${parts[1]}) ${parts[2]}-${parts[3]}`;
}

async function loadSiteContent() {
  try {
    const response = await fetch("/api/site", { headers: { accept: "application/json" } });
    if (!response.ok) return;
    const { settings, products } = await response.json();
    if (settings) updateSiteSettings(settings);
    if (!products?.length) return;

    document.querySelector("[data-catalog-tools]").hidden = false;
    document.querySelector("[data-catalog-empty]").hidden = true;
    catalogGrid.hidden = false;
    renderCatalog(products, settings?.whatsapp);
    connectCategoryFilter((category) => renderCatalog(products, settings?.whatsapp, category));
  } catch {
    // The built-in contact information remains available when the catalog is offline.
  }
}

loadSiteContent();
