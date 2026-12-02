(() => {
  const statusText = document.getElementById('status-text');
  const modeButtons = [...document.querySelectorAll('.mode-btn')];
  const modes = ['setup', 'video', 'snip', 'editor', 'recovery'];

  function setMode(mode) {
    document.body.classList.remove(...modes.map((name) => `mode-${name}`));
    document.body.classList.add(`mode-${mode}`);
    for (const button of modeButtons) button.classList.toggle('active', button.dataset.mode === mode);
    const labels = {
      setup: 'Ready · Compact mode',
      video: 'Recording ready · Review mode',
      snip: 'Snip copied · Annotate if needed',
      editor: 'Large editor · Precision markup',
      recovery: 'Recovery available · Compact mode',
    };
    statusText.textContent = labels[mode] || labels.setup;
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }

  for (const group of document.querySelectorAll('.segmented')) {
    group.addEventListener('click', (event) => {
      const button = event.target.closest('.segment');
      if (!button) return;
      for (const segment of group.querySelectorAll('.segment')) segment.classList.remove('active');
      button.classList.add('active');
    });
  }

  for (const toolbar of document.querySelectorAll('.annotation-toolbar, .editor-toolrail')) {
    toolbar.addEventListener('click', (event) => {
      const tool = event.target.closest('.tool-btn');
      const swatch = event.target.closest('.color-swatch');
      if (tool && ['Pen', 'Highlighter', 'Eraser', 'Crop'].includes(tool.title)) {
        for (const button of toolbar.querySelectorAll('.tool-btn')) {
          if (['Pen', 'Highlighter', 'Eraser', 'Crop'].includes(button.title)) button.classList.remove('active');
        }
        tool.classList.add('active');
      }
      if (swatch) {
        for (const button of toolbar.querySelectorAll('.color-swatch')) button.classList.remove('active');
        swatch.classList.add('active');
      }
    });
  }

  const settingsToggle = document.getElementById('toggle-capture-settings');
  settingsToggle.addEventListener('click', () => {
    const open = document.body.classList.toggle('settings-open');
    settingsToggle.setAttribute('aria-expanded', String(open));
    statusText.textContent = open ? 'Capture settings expanded' : 'Ready · Compact mode';
  });

  document.getElementById('new-recording').addEventListener('click', () => setMode('video'));
  document.getElementById('new-snip').addEventListener('click', () => setMode('snip'));
  for (const button of document.querySelectorAll('.mini-video')) button.addEventListener('click', () => setMode('video'));
  for (const button of document.querySelectorAll('.mini-snip')) button.addEventListener('click', () => setMode('snip'));
  document.getElementById('open-editor').addEventListener('click', () => setMode('editor'));
  document.querySelector('.editor-close').addEventListener('click', () => setMode('snip'));
  document.querySelector('.editor-done').addEventListener('click', () => setMode('snip'));

  const statusActions = new Map([
    ['repeat-last', 'Repeating last capture…'],
    ['copy-prompt', 'Prompt copied · Attach capture separately'],
    ['copy-video', 'Video file copied'],
    ['export-bundle', 'Agent bundle exported'],
    ['copy-image', 'Image copied to clipboard'],
    ['snip-bundle', 'Annotated snip added to agent bundle'],
    ['save-snip', 'Snip saved'],
    ['save-as', 'Recording saved'],
  ]);

  for (const [id, message] of statusActions) {
    const element = document.getElementById(id);
    if (element) element.addEventListener('click', () => { statusText.textContent = message; });
  }
})();
