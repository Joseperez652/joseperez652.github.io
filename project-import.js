(function () {
  function showStatus(text) {
    var loading = document.getElementById('loading');
    var status = document.getElementById('status');
    if (loading) loading.style.display = 'flex';
    if (status) status.textContent = text;
  }

  function finish(input, module) {
    module.jrcProjectPickerOpen = false;
    if (input.parentNode) input.parentNode.removeChild(input);
    if (window.jrcEditorReady) window.jrcEditorReady();
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(new Uint8Array(reader.result)); };
      reader.onerror = function () { reject(reader.error || new Error('Could not read ' + file.name)); };
      reader.readAsArrayBuffer(file);
    });
  }

  window.jrcChooseProjectFolder = function () {
    var module = window.jrcEditorModule;
    if (!module || module.jrcProjectPickerOpen) return;
    module.jrcProjectPickerOpen = true;

    var input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.webkitdirectory = true;
    input.setAttribute('directory', '');
    input.style.display = 'none';

    input.addEventListener('cancel', function () { finish(input, module); }, { once: true });
    input.addEventListener('change', function () {
      (async function () {
        var target = '';
        var fs = module.FS;
        try {
          var files = Array.from(input.files || []);
          if (!files.length) return;
          var paths = files.map(function (file) { return file.webkitRelativePath || ''; });
          if (paths.some(function (path) { return !path; }))
            throw new Error('Select the project folder, not individual files.');

          var root = paths[0].split('/')[0];
          if (!root || root === '.' || root === '..' || /[\/\\:*?"<>|\x00-\x1f]/.test(root))
            throw new Error('The selected folder has an invalid project name.');
          if (paths.some(function (path) {
            var parts = path.split('/');
            return parts[0] !== root || parts.length < 2 ||
              parts.some(function (part) { return !part || part === '.' || part === '..'; });
          }))
            throw new Error('Select one project folder at a time.');
          if (!paths.some(function (path) {
            var parts = path.split('/');
            return parts[1] === 'scenes' && /\.scene$/i.test(parts[parts.length - 1]);
          }))
            throw new Error('The selected folder must contain a scenes folder with a .scene file.');

          var base = '/data/JRC Projects';
          fs.mkdirTree(base);
          target = base + '/' + root;
          var suffix = 2;
          while (fs.analyzePath(target).exists)
            target = base + '/' + root + ' (Imported ' + suffix++ + ')';

          for (var i = 0; i < files.length; ++i) {
            var destination = target + '/' + paths[i].split('/').slice(1).join('/');
            fs.mkdirTree(destination.slice(0, destination.lastIndexOf('/')));
            fs.writeFile(destination, await readFile(files[i]));
          }
          await new Promise(function (resolve, reject) {
            fs.syncfs(false, function (error) { error ? reject(error) : resolve(); });
          });
          module.jrcImportedProject = target;
        } catch (error) {
          if (target) {
            try {
              if (fs.analyzePath(target).exists) fs.rmdirTree(target);
            } catch (cleanupError) {
              error = new Error(String(error && error.message || error) +
                ' A partial copy could not be removed from browser storage.');
            }
          }
          module.jrcProjectImportError = 'Project import failed: ' + String(error && error.message || error);
        } finally {
          finish(input, module);
        }
      })();
    }, { once: true });

    document.body.appendChild(input);
    showStatus('Choose a JRC project folder containing scenes/');
    try {
      input.click();
    } catch (error) {
      module.jrcProjectImportError = 'Could not open the project folder picker: ' + String(error && error.message || error);
      finish(input, module);
    }
  };
})();
