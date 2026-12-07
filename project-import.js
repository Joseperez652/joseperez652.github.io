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

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; ++i) {
      crc ^= bytes[i];
      for (var bit = 0; bit < 8; ++bit) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zipError(message) {
    throw new Error(message);
  }

  async function importZip(file, module) {
    var fs = module.FS;
    if (file.size > 100 * 1024 * 1024) zipError('The ZIP file is larger than the 100 MB phone import limit.');
    var bytes = await readFile(file);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var end = -1;
    for (var at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); --at) {
      if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
    }
    if (end < 0) zipError('This is not a supported ZIP archive.');
    if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0)
      zipError('Multi-disk ZIP archives are not supported.');

    var count = view.getUint16(end + 10, true);
    var directorySize = view.getUint32(end + 12, true);
    var directoryOffset = view.getUint32(end + 16, true);
    if (count > 5000 || directoryOffset + directorySize > end) zipError('The ZIP directory is invalid or too large.');
    var entries = [];
    var cursor = directoryOffset;
    var totalUncompressed = 0;
    var decoder = new TextDecoder('utf-8', { fatal: true });

    for (var index = 0; index < count; ++index) {
      if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50)
        zipError('The ZIP directory contains an invalid entry.');
      var flags = view.getUint16(cursor + 8, true);
      var method = view.getUint16(cursor + 10, true);
      var checksum = view.getUint32(cursor + 16, true);
      var compressedSize = view.getUint32(cursor + 20, true);
      var uncompressedSize = view.getUint32(cursor + 24, true);
      var nameLength = view.getUint16(cursor + 28, true);
      var extraLength = view.getUint16(cursor + 30, true);
      var commentLength = view.getUint16(cursor + 32, true);
      var disk = view.getUint16(cursor + 34, true);
      var externalAttributes = view.getUint32(cursor + 38, true);
      var localOffset = view.getUint32(cursor + 42, true);
      var nameStart = cursor + 46;
      var next = nameStart + nameLength + extraLength + commentLength;
      if (next > bytes.length || disk !== 0) zipError('The ZIP directory entry is truncated or spans disks.');
      var name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength)).replace(/\\/g, '/');
      cursor = next;
      if (name.endsWith('/')) continue;
      if ((flags & 1) !== 0) zipError('Encrypted ZIP files are not supported.');
      if (method !== 0 && method !== 8) zipError('The ZIP uses a compression method this browser cannot import.');
      if (name.startsWith('/') || /^[A-Za-z]:/.test(name) ||
          name.split('/').some(function (part) {
            return !part || part === '.' || part === '..' || /[<>:"|?*\x00-\x1f]/.test(part);
          }))
        zipError('The ZIP contains an unsafe file path.');
      var fileMode = externalAttributes >>> 16;
      if ((fileMode & 0xf000) === 0xa000) zipError('The ZIP contains a symbolic link, which cannot be imported safely.');
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > 200 * 1024 * 1024 || uncompressedSize > 50 * 1024 * 1024 ||
          (compressedSize === 0 && uncompressedSize > 0) ||
          (compressedSize > 0 && uncompressedSize / compressedSize > 200))
        zipError('The ZIP expands beyond the 200 MB phone import limit.');
      entries.push({
        name: name,
        method: method,
        checksum: checksum,
        compressedSize: compressedSize,
        uncompressedSize: uncompressedSize,
        localOffset: localOffset
      });
    }
    if (!entries.length) zipError('The ZIP does not contain any project files.');

    var paths = entries.map(function (entry) { return entry.name; });
    var first = paths[0].split('/')[0];
    var hasWrapper = paths.every(function (path) { return path.indexOf(first + '/') === 0; }) &&
      paths.some(function (path) { return path.indexOf(first + '/scenes/') === 0 && /\.scene$/i.test(path); });
    var rootPrefix = hasWrapper ? first + '/' : '';
    paths = paths.map(function (path) { return rootPrefix ? path.slice(rootPrefix.length) : path; });
    if (!paths.some(function (path) { return path.indexOf('scenes/') === 0 && /\.scene$/i.test(path); }))
      zipError('The ZIP must contain a scenes folder with at least one .scene file.');

    var projectName = (file.name || 'Imported Project').replace(/\.zip$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim();
    if (!projectName) projectName = 'Imported Project';
    var base = '/data/JRC Projects';
    fs.mkdirTree(base);
    var target = base + '/' + projectName;
    var suffix = 2;
    while (fs.analyzePath(target).exists) target = base + '/' + projectName + ' (Imported ' + suffix++ + ')';

    try {
      fs.mkdirTree(target);
      for (var entryIndex = 0; entryIndex < entries.length; ++entryIndex) {
        var entry = entries[entryIndex];
        var local = entry.localOffset;
        if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50)
          zipError('The ZIP file data is invalid.');
        var localNameLength = view.getUint16(local + 26, true);
        var localExtraLength = view.getUint16(local + 28, true);
        var dataStart = local + 30 + localNameLength + localExtraLength;
        var dataEnd = dataStart + entry.compressedSize;
        if (dataEnd > bytes.length) zipError('The ZIP file data is truncated.');
        var compressed = bytes.subarray(dataStart, dataEnd);
        var contents;
        if (entry.method === 0) {
          contents = new Uint8Array(compressed);
        } else {
          if (typeof DecompressionStream !== 'function')
            zipError('This browser cannot unpack compressed ZIP files. Re-export as an uncompressed ZIP or use a newer browser.');
          var stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          contents = new Uint8Array(await new Response(stream).arrayBuffer());
        }
        if (contents.length !== entry.uncompressedSize || crc32(contents) !== entry.checksum)
          zipError('A ZIP file is damaged or incomplete: ' + entry.name);
        var destination = target + '/' + paths[entryIndex];
        fs.mkdirTree(destination.slice(0, destination.lastIndexOf('/')));
        fs.writeFile(destination, contents);
      }
      await new Promise(function (resolve, reject) {
        fs.syncfs(false, function (error) { error ? reject(error) : resolve(); });
      });
      module.jrcImportedProject = target;
    } catch (error) {
      try {
        if (fs.analyzePath(target).exists) fs.rmdirTree(target);
      } catch (cleanupError) {
        throw new Error(String(error && error.message || error) + ' A partial copy could not be removed from browser storage.');
      }
      throw error;
    }
  }

  function add16(view, offset, value) { view.setUint16(offset, value, true); }
  function add32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

  function walkProject(fs, path, relative, output) {
    fs.readdir(path).forEach(function (name) {
      if (name === '.' || name === '..') return;
      var full = path + '/' + name;
      var child = relative ? relative + '/' + name : name;
      var stat = fs.stat(full);
      if (fs.isDir(stat.mode)) walkProject(fs, full, child, output);
      else output.push({ path: child, full: full });
    });
  }

  function exportZip(path, module) {
    var fs = module.FS;
    var files = [];
    walkProject(fs, path, '', files);
    if (!files.length) zipError('This project has no files to export.');
    if (files.length > 5000) zipError('The project has too many files for phone export.');
    var encoder = new TextEncoder();
    var localParts = [];
    var centralParts = [];
    var offset = 0;
    var totalBytes = 0;

    files.forEach(function (file) {
      var name = encoder.encode(file.path);
      var data = fs.readFile(file.full);
      totalBytes += data.length;
      if (name.length > 65535 || data.length > 50 * 1024 * 1024 || totalBytes > 100 * 1024 * 1024)
        zipError('The project exceeds the 100 MB phone export limit.');
      var checksum = crc32(data);
      var local = new Uint8Array(30);
      var localView = new DataView(local.buffer);
      add32(localView, 0, 0x04034b50); add16(localView, 4, 20); add16(localView, 6, 0x0800);
      add16(localView, 8, 0); add16(localView, 10, 0); add16(localView, 12, 0);
      add32(localView, 14, checksum); add32(localView, 18, data.length); add32(localView, 22, data.length);
      add16(localView, 26, name.length); add16(localView, 28, 0);
      localParts.push(local, name, data);

      var central = new Uint8Array(46);
      var centralView = new DataView(central.buffer);
      add32(centralView, 0, 0x02014b50); add16(centralView, 4, 20); add16(centralView, 6, 20);
      add16(centralView, 8, 0x0800); add16(centralView, 10, 0); add16(centralView, 12, 0); add16(centralView, 14, 0);
      add32(centralView, 16, checksum); add32(centralView, 20, data.length); add32(centralView, 24, data.length);
      add16(centralView, 28, name.length); add16(centralView, 30, 0); add16(centralView, 32, 0);
      add16(centralView, 34, 0); add16(centralView, 36, 0); add32(centralView, 38, 0); add32(centralView, 42, offset);
      centralParts.push(central, name);
      offset += local.length + name.length + data.length;
    });

    var directorySize = centralParts.reduce(function (sum, part) { return sum + part.length; }, 0);
    var end = new Uint8Array(22);
    var endView = new DataView(end.buffer);
    add32(endView, 0, 0x06054b50); add16(endView, 4, 0); add16(endView, 6, 0);
    add16(endView, 8, files.length); add16(endView, 10, files.length);
    add32(endView, 12, directorySize); add32(endView, 16, offset); add16(endView, 20, 0);
    var blob = new Blob(localParts.concat(centralParts, [end]), { type: 'application/zip' });
    var filename = (path.split('/').pop() || 'JRC-Project') + '.zip';
    var zipFile = new File([blob], filename, { type: 'application/zip' });
    if (navigator.canShare && navigator.canShare({ files: [zipFile] }) && navigator.share) {
      navigator.share({ files: [zipFile], title: filename }).catch(function (error) {
        if (error && error.name !== 'AbortError' && window.jrcShowToast)
          window.jrcShowToast('Could not open the Files/share sheet: ' + error.message, true);
      });
    } else {
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
  }

  window.jrcChooseProjectZip = function () {
    var module = window.jrcEditorModule;
    if (!module || module.jrcProjectPickerOpen) return;
    module.jrcProjectPickerOpen = true;
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.style.display = 'none';
    input.addEventListener('cancel', function () { finish(input, module); }, { once: true });
    input.addEventListener('change', function () {
      (async function () {
        try {
          var file = input.files && input.files[0];
          if (file) {
            showStatus('Importing project ZIP…');
            await importZip(file, module);
          }
        } catch (error) {
          var message = 'Project import failed: ' + String(error && error.message || error);
          module.jrcProjectImportError = message;
          if (window.jrcShowToast) window.jrcShowToast(message, true);
        } finally {
          finish(input, module);
        }
      })();
    }, { once: true });
    document.body.appendChild(input);
    showStatus('Choose a project ZIP file');
    try { input.click(); }
    catch (error) {
      module.jrcProjectImportError = 'Could not open the project ZIP picker: ' + String(error && error.message || error);
      finish(input, module);
    }
  };

  window.jrcExportProject = function (path) {
    var module = window.jrcEditorModule;
    if (!module) return;
    try {
      exportZip(path, module);
      if (window.jrcShowToast) window.jrcShowToast('Project ZIP downloaded. Keep it in Files to back up or move your project.', false);
    } catch (error) {
      if (window.jrcShowToast) window.jrcShowToast('Project export failed: ' + String(error && error.message || error), true);
      console.error('JRC project export failed:', error);
    }
  };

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
          if (window.jrcShowToast) window.jrcShowToast(module.jrcProjectImportError, true);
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
