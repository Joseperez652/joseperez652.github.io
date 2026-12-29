(function () {
  var pending = new Map();
  var loaded = new Set();
  var catalogPromise;
  var statusElement;
  var toastElement;
  var waiting = 0;
  var failed = null;
  var toastGeneration = 0;

  function statusNode() {
    if (statusElement) return statusElement;
    statusElement = document.createElement('div');
    statusElement.setAttribute('role', 'status');
    statusElement.style.cssText = 'position:fixed;z-index:5;left:50%;bottom:calc(env(safe-area-inset-bottom, 0px) + 54px);' +
      'transform:translateX(-50%);max-width:90vw;padding:8px 12px;border-radius:8px;background:#171b20;color:#fff;' +
      'font:13px system-ui,sans-serif;box-shadow:0 2px 10px #0008;display:none;pointer-events:none;text-align:center';
    document.body.appendChild(statusElement);
    return statusElement;
  }

  function showStatus(text, isError) {
    var node = statusNode();
    node.textContent = text;
    node.style.color = isError ? '#ff9a86' : '#fff';
    node.style.display = text ? 'block' : 'none';
  }

  window.jrcShowToast = function (text, isError) {
    if (!toastElement) {
      toastElement = document.createElement('div');
      toastElement.setAttribute('role', 'status');
      toastElement.style.cssText = 'position:fixed;z-index:6;left:50%;bottom:calc(env(safe-area-inset-bottom, 0px) + 54px);' +
        'transform:translateX(-50%);max-width:90vw;padding:9px 13px;border-radius:8px;background:#171b20;color:#fff;' +
        'font:13px system-ui,sans-serif;box-shadow:0 2px 10px #0008;text-align:center';
      document.body.appendChild(toastElement);
    }
    var generation = ++toastGeneration;
    toastElement.textContent = text;
    toastElement.style.color = isError ? '#ff9a86' : '#fff';
    toastElement.style.display = text ? 'block' : 'none';
    setTimeout(function () {
      if (generation === toastGeneration && toastElement) toastElement.style.display = 'none';
    }, isError ? 9000 : 5000);
  };

  function updateProgress() {
    if (failed) {
      showStatus(failed, true);
    } else if (waiting) {
      showStatus('Loading engine assets (' + waiting + ' remaining)…', false);
    } else {
      showStatus('', false);
    }
  }

  function getCatalog() {
    if (!catalogPromise) {
      catalogPromise = fetch('engine-assets/catalog.json', { cache: 'no-cache' }).then(function (response) {
        if (!response.ok) throw new Error('Could not load the engine asset catalog (HTTP ' + response.status + ').');
        return response.json();
      }).then(function (catalog) {
        if (!catalog || !Array.isArray(catalog.files)) throw new Error('The engine asset catalog is invalid.');
        return catalog.files;
      });
    }
    return catalogPromise;
  }

  function validPath(path) {
    if (typeof path !== 'string') return '';
    var clean = path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.split('/').some(function (part) { return !part || part === '.' || part === '..'; })) return '';
    return clean;
  }

  function loadFile(path) {
    if (loaded.has(path)) return Promise.resolve();
    if (pending.has(path)) return pending.get(path);
    var promise = fetch('engine-assets/' + path.split('/').map(encodeURIComponent).join('/'), { cache: 'no-cache' })
      .then(function (response) {
        if (!response.ok) throw new Error('Could not load ' + path + ' (HTTP ' + response.status + ').');
        return response.arrayBuffer();
      }).then(function (buffer) {
        if (buffer.byteLength > 50 * 1024 * 1024) throw new Error('Engine asset is too large to load safely: ' + path);
        var module = window.jrcEditorModule;
        if (!module || !module.FS) throw new Error('The editor filesystem is not ready to receive engine assets.');
        var target = '/engine/' + path;
        var slash = target.lastIndexOf('/');
        module.FS.mkdirTree(target.slice(0, slash));
        module.FS.writeFile(target, new Uint8Array(buffer));
        loaded.add(path);
        waiting = Math.max(0, waiting - 1);
        updateProgress();
      }).catch(function (error) {
        waiting = Math.max(0, waiting - 1);
        pending.delete(path);
        throw error;
      }).then(function () {
        pending.delete(path);
      });
    pending.set(path, promise);
    waiting++;
    failed = null;
    updateProgress();
    return promise;
  }

  function ensureAssets(requestedPath) {
    var clean = validPath(requestedPath);
    if (!clean || !/^(materials|characters|skies|sounds)\//.test(clean)) {
      return Promise.reject(new Error('Unsupported engine asset path.'));
    }
    return getCatalog().then(function (files) {
      var matches = files.filter(function (file) {
        return file === clean || file.indexOf(clean + '/') === 0;
      });
      if (!matches.length) throw new Error('No bundled browser assets match ' + clean + '.');
      // Asking again for files that are already here must not make the engine look for them again.
      if (matches.every(function (file) { return loaded.has(file); })) return;
      return Promise.all(matches.map(loadFile)).then(function () {
        var module = window.jrcEditorModule;
        if (!module) throw new Error('The editor is not ready to load engine assets.');
        module.jrcRendererAssetRevision = (module.jrcRendererAssetRevision || 0) + 1;
      });
    }).catch(function (error) {
      failed = error && error.message ? error.message : String(error);
      updateProgress();
      console.error('JRC engine asset load failed:', error);
    });
  }

  window.jrcEnsureEngineAssets = ensureAssets;
  window.jrcEnsureEngineAsset = function (path) {
    return ensureAssets(path);
  };
})();
