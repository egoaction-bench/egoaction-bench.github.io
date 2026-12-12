// The replay uses native frames of the published sample. The exclusive end
// belongs to the next action, even when stepping or resuming at the boundary.
export function createActionReplay(sample, seekTo) {
  const dialog = document.querySelector("#action-replay");
  const el = selector => dialog.querySelector(selector);
  const toggle = el("#replay-toggle");
  const prev = el("#replay-prev");
  const next = el("#replay-next");
  const action = sample.actions.find(a => a.id === "l_3");
  const fps = sample.sourceFps;
  const first = Math.round(action.start * fps);
  const end = Math.round(action.end * fps);
  const frameMs = 1000 / (fps * 0.25);
  const frames = new Map();
  let current = first;
  let animation = null;

  for (let i = first; i < end; i++) {
    const image = new Image(960, 540);
    image.alt = "";
    el("#replay-stage").append(image);
    const button = document.createElement("button");
    button.type = "button";
    button.title = (i / fps).toFixed(2) + " s";
    button.setAttribute("aria-label", "Frame " + i + ", " + button.title);
    button.setAttribute("aria-pressed", "false");
    const crop = document.createElement("span");
    crop.className = "crop";
    const thumbnail = image.cloneNode();
    crop.append(thumbnail);
    button.append(crop, String(i));
    button.addEventListener("click", () => pauseAt(i));
    el("#replay-strip").append(button);
    frames.set(i, { image, thumbnail, button });
  }

  // Keep the frame downloads off the initial page load. Start them as the
  // viewer enters the viewport, before the third preset comes into view.
  let ready;
  function loadFrames() {
    return ready ??= Promise.all(Array.from(frames, ([index, { image, thumbnail }]) => {
      image.src = thumbnail.src = "assets/frames/" + index + ".jpg";
      return image.decode();
    }));
  }
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer.disconnect();
      loadFrames();
    }
  });
  observer.observe(document.querySelector(".viewer"));

  function show(frame) {
    frames.get(current).image.classList.remove("active");
    frames.get(current).button.setAttribute("aria-pressed", "false");
    current = frame;
    frames.get(current).image.classList.add("active");
    frames.get(current).button.setAttribute("aria-pressed", "true");
    el("#replay-frame").value = "Frame " + frame;
    el("#replay-time").value = (frame / fps).toFixed(2) + " s";
    prev.disabled = frame === first;
    next.disabled = frame === end - 1;
  }

  function label(playing) {
    const icon = playing ? "M5 3h3.5v14H5zM12 3h3.5v14H12z" : "M5 3 17 10 5 17Z";
    const text = playing ? "Pause" : current === end - 1 ? "Replay" : "Play";
    toggle.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="' + icon + '"/></svg><span>' + text + '</span>';
  }

  function pauseAt(frame) {
    cancelAnimationFrame(animation);
    animation = null;
    show(frame);
    label(false);
  }

  function play() {
    if (current === end - 1) show(first);
    label(true);
    let nextAt;
    function advance(now) {
      nextAt ??= now + frameMs;
      if (now >= nextAt) {
        if (current === end - 1) { pauseAt(current); return; }
        // Present every source frame, even after a delayed browser paint.
        show(current + 1);
        nextAt = now - nextAt >= frameMs ? now + frameMs : nextAt + frameMs;
      }
      animation = requestAnimationFrame(advance);
    }
    animation = requestAnimationFrame(advance);
  }

  toggle.addEventListener("click", () => animation === null ? play() : pauseAt(current));
  prev.addEventListener("click", () => pauseAt(current - 1));
  next.addEventListener("click", () => pauseAt(current + 1));
  el("#close-replay").addEventListener("click", () => dialog.close());
  dialog.addEventListener("keydown", event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      pauseAt(Math.max(first, Math.min(end - 1, current + step)));
    }
  });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener("close", () => {
    pauseAt(current);
    seekTo(current / fps, { stepFrame: current });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && dialog.open) pauseAt(current);
  });

  return async function openReplay() {
    await loadFrames();
    dialog.showModal();
    show(first);
    play();
  };
}
