(() => {
  "use strict";

  const MAX_IMAGES = 8;
  const MAX_IMAGE_BYTES = 750 * 1024;
  const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
  const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
  const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const IMAGE_DATA = /^data:image\/(?:jpeg|png|webp);base64,/;

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("无法读取图片。"));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  }

  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("图片无法打开，请选用 JPG、PNG 或 WebP。")); };
      image.src = url;
    });
  }

  async function prepareImage(file) {
    if (!file.size || file.size > MAX_SOURCE_BYTES) throw new Error("请选择25MB以内的图片。");
    if (!ACCEPTED_TYPES.includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name || "")) {
      throw new Error("仅支持 JPG、PNG、WebP 图片。");
    }
    const image = await loadImage(file);
    if (ACCEPTED_TYPES.includes(file.type) && file.size <= MAX_IMAGE_BYTES) return blobToDataURL(file);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器无法压缩图片。");
    let scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
    while (scale > 0.045) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [.94, .85, .74, .62]) {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size <= MAX_IMAGE_BYTES) return blobToDataURL(blob);
      }
      scale *= .75;
    }
    throw new Error("无法压缩图片，请裁剪后重试。");
  }

  // Browser-generated line breaks are flattened into text; pasted markup is
  // never serialized. Only images explicitly inserted by this editor are kept.
  function readBlocks(root) {
    const blocks = [];
    const addText = (text) => {
      text = text.replace(/\u200b/g, "");
      if (!text) return;
      const last = blocks[blocks.length - 1];
      if (last?.type === "text") last.text += text;
      else blocks.push({ type: "text", text });
    };
    const boundary = () => {
      const last = blocks[blocks.length - 1];
      if (last && (last.type !== "text" || !last.text.endsWith("\n"))) addText("\n");
    };
    const visit = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { addText(node.nodeValue || ""); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.tagName === "IMG") {
        const src = node.getAttribute("src") || "";
        if (node.dataset.editorImage === "1" && IMAGE_DATA.test(src)) {
          blocks.push({ type: "image", base64: src.slice(src.indexOf(",") + 1) });
        }
        return;
      }
      if (node.tagName === "BR") { addText("\n"); return; }
      const line = /^(DIV|P|LI|BLOCKQUOTE|H[1-6])$/.test(node.tagName);
      if (line) boundary();
      for (const child of node.childNodes) visit(child);
      if (line && node.nextSibling) boundary();
    };
    for (const child of root.childNodes) visit(child);
    return blocks;
  }

  function create(host, { label, placeholder, limit, onChange = () => {} }) {
    const toolbar = document.createElement("div");
    toolbar.className = "document-toolbar";
    const imageButton = document.createElement("button");
    imageButton.type = "button";
    imageButton.className = "secondary document-add-image";
    imageButton.textContent = "＋ 插入图片";
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "secondary document-remove-image";
    removeButton.textContent = "移除选中图片";
    removeButton.hidden = true;
    const file = document.createElement("input");
    file.className = "document-file";
    file.type = "file";
    file.accept = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
    file.multiple = true;
    file.tabIndex = -1;
    file.setAttribute("aria-hidden", "true");
    const editor = document.createElement("div");
    editor.className = "document-editor";
    editor.setAttribute("contenteditable", "true");
    editor.setAttribute("role", "textbox");
    editor.setAttribute("aria-label", label);
    editor.setAttribute("aria-multiline", "true");
    editor.dataset.placeholder = placeholder;
    const footer = document.createElement("div");
    footer.className = "document-footer";
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const count = document.createElement("span");
    count.className = "document-count";
    footer.append(status, count);
    toolbar.append(imageButton, removeButton, file);
    host.append(toolbar, editor, footer);

    let savedRange = null;
    let selectedImage = null;
    let busy = false;
    let disabled = false;

    function value() {
      const blocks = readBlocks(editor);
      const textLength = blocks.reduce((sum, block) => sum + (block.type === "text" ? block.text.length : 0), 0);
      const imageCount = blocks.filter((block) => block.type === "image").length;
      const content = blocks.map((block) => block.type === "text" ? block.text : "\n").join("").trim();
      return {
        blocks, content, textLength, imageCount,
        valid: (Boolean(content) || imageCount > 0) && textLength <= limit && imageCount <= MAX_IMAGES,
      };
    }

    function setStatus(message = "", error = false) {
      status.textContent = message;
      status.classList.toggle("error", error);
    }

    function update(notify = true) {
      const current = value();
      count.textContent = current.textLength + " / " + limit + " 字 · " + current.imageCount + " / " + MAX_IMAGES + " 图";
      count.classList.toggle("error", current.textLength > limit || current.imageCount > MAX_IMAGES);
      editor.dataset.empty = String(!current.content && !current.imageCount);
      const editable = String(!busy && !disabled);
      if (editor.getAttribute("contenteditable") !== editable) editor.setAttribute("contenteditable", editable);
      imageButton.disabled = busy || disabled || current.imageCount >= MAX_IMAGES;
      file.disabled = busy || disabled;
      if (selectedImage && !editor.contains(selectedImage)) selectedImage = null;
      removeButton.hidden = !selectedImage;
      removeButton.disabled = busy || disabled;
      if (notify) onChange(current);
    }

    function remember() {
      if (busy || disabled) return;
      const selection = window.getSelection();
      if (selection?.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) {
        savedRange = selection.getRangeAt(0).cloneRange();
      }
    }

    function clearSelection() {
      if (selectedImage) delete selectedImage.dataset.selected;
      selectedImage = null;
    }

    function caretRange() {
      if (savedRange && editor.contains(savedRange.commonAncestorContainer)) return savedRange.cloneRange();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      return range;
    }

    function putSelection(range) {
      const selection = window.getSelection();
      if (!selection) return;
      selection.removeAllRanges();
      selection.addRange(range);
      savedRange = range.cloneRange();
    }

    function insertNodes(nodes, at) {
      const range = at || caretRange();
      range.deleteContents();
      const fragment = document.createDocumentFragment();
      for (const node of nodes) fragment.append(node);
      range.insertNode(fragment);
      const last = nodes[nodes.length - 1];
      if (last.nodeType === Node.TEXT_NODE) range.setStart(last, last.length);
      else range.setStartAfter(last);
      range.collapse(true);
      editor.focus({ preventScroll: true });
      putSelection(range);
      clearSelection();
      update();
    }

    async function insertFiles(files) {
      if (disabled || busy || !files.length) return;
      if (value().imageCount + files.length > MAX_IMAGES) {
        setStatus("每篇最多插入8张图片，请减少数量。", true);
        return;
      }
      remember();
      const insertionRange = caretRange();
      busy = true;
      setStatus("正在处理图片…");
      update();
      const nodes = [];
      try {
        for (const source of files) {
          const src = await prepareImage(source);
          const image = document.createElement("img");
          image.src = src;
          image.alt = "插入的图片";
          image.dataset.editorImage = "1";
          image.contentEditable = "false";
          image.draggable = false;
          nodes.push(image);
          // Keep a writable caret after a final image, including on mobile.
          nodes.push(document.createTextNode("\u200b"));
        }
        busy = false;
        update(false);
        insertNodes(nodes, editor.contains(insertionRange.commonAncestorContainer) ? insertionRange : caretRange());
        setStatus("图片已插入，可继续输入文字。");
      } catch (error) {
        setStatus(error.message || "无法插入图片，请重试。", true);
      } finally {
        busy = false;
        file.value = "";
        update();
      }
    }

    document.addEventListener("selectionchange", remember);
    editor.addEventListener("input", () => { remember(); clearSelection(); setStatus(); update(); });
    editor.addEventListener("click", (event) => {
      clearSelection();
      if (event.target.matches('img[data-editor-image="1"]')) {
        selectedImage = event.target;
        selectedImage.dataset.selected = "1";
      }
      remember();
      update(false);
    });
    imageButton.addEventListener("pointerdown", remember);
    imageButton.addEventListener("click", () => { remember(); file.click(); });
    file.addEventListener("change", () => { const files = Array.from(file.files || []); file.value = ""; insertFiles(files); });
    removeButton.addEventListener("click", () => {
      if (!selectedImage || disabled || busy) return;
      const range = document.createRange();
      range.setStartBefore(selectedImage);
      range.collapse(true);
      selectedImage.remove();
      selectedImage = null;
      editor.focus({ preventScroll: true });
      putSelection(range);
      setStatus("已移除图片。");
      update();
    });
    editor.addEventListener("paste", (event) => {
      event.preventDefault();
      if (disabled || busy) return;
      remember();
      const clipboard = event.clipboardData;
      const files = Array.from(clipboard?.files || []).filter((item) => item.type.startsWith("image/"));
      const itemFiles = Array.from(clipboard?.items || [])
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .map((item) => item.getAsFile()).filter(Boolean);
      if (files.length || itemFiles.length) { insertFiles(files.length ? files : itemFiles); return; }
      const text = clipboard?.getData("text/plain") || "";
      if (text) insertNodes([document.createTextNode(text)]);
    });
    editor.addEventListener("dragover", (event) => event.preventDefault());
    editor.addEventListener("drop", (event) => {
      event.preventDefault();
      if (disabled || busy) return;
      const files = Array.from(event.dataTransfer?.files || []).filter((item) => item.type.startsWith("image/"));
      if (files.length) insertFiles(files);
      else {
        const text = event.dataTransfer?.getData("text/plain") || "";
        if (text) insertNodes([document.createTextNode(text)]);
      }
    });
    update(false);
    return {
      value,
      isBusy: () => busy,
      setDisabled: (next) => { disabled = Boolean(next); update(false); },
      clear: () => { editor.replaceChildren(); savedRange = null; clearSelection(); setStatus(); update(); },
    };
  }

  function render(container, record, apiBase, openImage) {
    container.replaceChildren();
    if (!Array.isArray(record.blocks)) {
      container.textContent = record.content || "";
      return;
    }
    let number = 0;
    for (const block of record.blocks) {
      if (block?.type === "text" && typeof block.text === "string") {
        container.append(document.createTextNode(block.text));
      } else if (block?.type === "image" && ID.test(block.id)) {
        number++;
        const url = apiBase + "/inline-images/" + encodeURIComponent(block.id);
        const label = "正文图片 " + number;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "document-image";
        button.setAttribute("aria-label", label + "，点击放大");
        const image = document.createElement("img");
        image.src = url;
        image.alt = label;
        image.loading = "lazy";
        image.decoding = "async";
        button.append(image);
        button.addEventListener("click", () => openImage(url, label));
        container.append(button);
      }
    }
  }

  window.StockDocumentEditor = { create, render, prepareImage };
})();
