        let canvas = null;

        document.addEventListener('alpine:init', () => {
            
            Alpine.data('toastData', () => ({
                toasts: [],
                addToast(detail) {
                    const id = Date.now();
                    const toast = { id, message: detail.message, type: detail.type || 'info', visible: true };
                    this.toasts.push(toast);
                    setTimeout(() => {
                        this.removeToast(id);
                    }, detail.timeout || 3000);
                },
                removeToast(id) {
                    const toast = this.toasts.find(t => t.id === id);
                    if (toast) {
                        toast.visible = false;
                        setTimeout(() => {
                            this.toasts = this.toasts.filter(t => t.id !== id);
                        }, 300); // Wait for transition
                    }
                }
            }));

            Alpine.data('galleryData', () => ({
                isOpen: false,
                isLoading: false,
                folders: [],
                selectedFolder: null,
                previewImage: null,
                
                openGallery() {
                    this.isOpen = true;
                    this.fetchOutputs();
                },
                
                closeGallery() {
                    this.isOpen = false;
                    this.previewImage = null;
                },

                openPreview(imgSrc) {
                    this.previewImage = imgSrc;
                },

                closePreview() {
                    this.previewImage = null;
                },

                async forceDownload(url) {
                    try {
                        const response = await fetch(url);
                        const blob = await response.blob();
                        const objectUrl = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = objectUrl;
                        a.download = url.split('/').pop();
                        // Stop propagation so this synthetic click doesn't trigger @click.away and close the modal
                        a.addEventListener('click', (e) => e.stopPropagation());
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(objectUrl);
                    } catch (e) {
                        console.error('Download failed', e);
                        window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Download failed', type: 'error' } }));
                    }
                },

                async deleteImage() {
                    if (!this.previewImage || !this.selectedFolder) return;
                    
                    const fileName = this.previewImage.split('/').pop();
                    if (!confirm(`Are you sure you want to delete "${fileName}"?`)) {
                        return;
                    }
                    
                    try {
                        const response = await fetch(`/api/outputs/${this.selectedFolder.folder}/${fileName}`, {
                            method: 'DELETE'
                        });
                        
                        if (response.ok) {
                            this.closePreview();
                            await this.fetchOutputs();
                            // Reselect the folder to refresh images list
                            const updatedFolder = this.folders.find(f => f.folder === this.selectedFolder.folder);
                            if (updatedFolder) {
                                this.selectedFolder = updatedFolder;
                            } else {
                                this.selectedFolder = null;
                            }
                            window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Image deleted', type: 'success' } }));
                        } else {
                            const result = await response.json();
                            window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: result.error || 'Failed to delete image', type: 'error' } }));
                        }
                    } catch (e) {
                        console.error('Error deleting image:', e);
                        window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Error deleting image', type: 'error' } }));
                    }
                },
                
                async fetchOutputs() {
                    this.isLoading = true;
                    try {
                        const response = await fetch('/api/outputs');
                        const data = await response.json();
                        this.folders = data;
                        if (this.folders.length > 0 && !this.selectedFolder) {
                            this.selectedFolder = this.folders[0];
                        }
                    } catch (e) {
                        console.error('Failed to fetch outputs:', e);
                    } finally {
                        this.isLoading = false;
                    }
                },
                
                selectFolder(folder) {
                    this.selectedFolder = folder;
                },

                async deleteFolder(folderName) {
                    if (!confirm(`Are you sure you want to delete the batch "${folderName}"? This cannot be undone.`)) {
                        return;
                    }
                    
                    try {
                        const response = await fetch(`/api/outputs/${folderName}`, {
                            method: 'DELETE'
                        });
                        
                        if (response.ok) {
                            // If we deleted the currently selected folder, clear the selection
                            if (this.selectedFolder && this.selectedFolder.folder === folderName) {
                                this.selectedFolder = null;
                            }
                            // Refresh the list
                            await this.fetchOutputs();
                        } else {
                            const result = await response.json();
                            window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: result.error || 'Failed to delete folder', type: 'error' } }));
                        }
                    } catch (e) {
                        console.error('Error deleting folder:', e);
                        window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Error deleting folder', type: 'error' } }));
                    }
                }
            }));

            Alpine.data('headerData', () => ({
                uploadBackground(e) {
                    const file = e.target.files[0];
                    if (!file) return;
                    
                    const reader = new FileReader();
                    reader.onload = function(f) {
                        const data = f.target.result;
                        fabric.Image.fromURL(data, function(img) {
                            const maxWidth = 800;
                            let scale = 1;
                            if (img.width > maxWidth) {
                                scale = maxWidth / img.width;
                            }
                            img.scale(scale);
                            
                            canvas.setWidth(img.getScaledWidth());
                            canvas.setHeight(img.getScaledHeight());
                            canvas.setBackgroundImage(img, canvas.renderAll.bind(canvas));
                            window.dispatchEvent(new CustomEvent('background-loaded'));
                        });
                    };
                    reader.readAsDataURL(file);
                }
            }));

            Alpine.data('editorData', () => ({
                hasBackground: false,
                activeObject: null,
                dataFile: null,
                dataFileName: '',
                parsedNames: [],
                isGenerating: false,
                generationProgress: 0,
                statusMessage: '',
                statusError: false,
                hasPlaceholderState: false,
                
                textStyle: {
                    fill: '#000000',
                    fontFamily: 'Arial',
                    fontSize: 40
                },
                
                rectStyle: {
                    fill: '#ffffff'
                },

                get canRun() {
                    return this.hasBackground && this.parsedNames.length > 0 && this.hasPlaceholderState;
                },

                init() {
                    // Custom Delete Icon for Fabric.js
                    const deleteIconRender = function(ctx, left, top, styleOverride, fabricObject) {
                        const size = this.cornerSize;
                        ctx.save();
                        ctx.translate(left, top);
                        ctx.beginPath();
                        ctx.arc(0, 0, size/2, 0, 2 * Math.PI, false);
                        ctx.fillStyle = '#ef4444';
                        ctx.fill();
                        ctx.lineWidth = 2;
                        ctx.strokeStyle = 'white';
                        ctx.beginPath();
                        ctx.moveTo(-size/4, -size/4);
                        ctx.lineTo(size/4, size/4);
                        ctx.moveTo(size/4, -size/4);
                        ctx.lineTo(-size/4, size/4);
                        ctx.stroke();
                        ctx.restore();
                    };

                    const deleteObject = (eventData, transform) => {
                        const target = transform.target;
                        const canvas = target.canvas;
                        canvas.remove(target);
                        canvas.requestRenderAll();
                        this.clearActive();
                        return true;
                    };

                    fabric.Object.prototype.controls.deleteControl = new fabric.Control({
                        x: 0.5,
                        y: -0.5,
                        offsetY: -16,
                        offsetX: 16,
                        cursorStyle: 'pointer',
                        mouseUpHandler: deleteObject,
                        render: deleteIconRender,
                        cornerSize: 24
                    });

                    canvas = new fabric.Canvas('editorCanvas', {
                        width: 800,
                        height: 600,
                        preserveObjectStacking: true
                    });
                    
                    window.addEventListener('background-loaded', () => {
                        this.hasBackground = true;
                    });
                    
                    canvas.on('selection:created', (e) => this.setActive(e.selected[0]));
                    canvas.on('selection:updated', (e) => this.setActive(e.selected[0]));
                    canvas.on('selection:cleared', () => this.clearActive());
                    
                    window.addEventListener('keydown', (e) => {
                        if (e.key === 'Delete' || e.key === 'Backspace') {
                            if (e.target.tagName.toLowerCase() === 'input') return;
                            if (this.activeObject && !this.activeObject.isEditing) {
                                canvas.remove(this.activeObject);
                                this.clearActive();
                            }
                        }
                    });

                    canvas.on('object:added', () => this.checkPlaceholder());
                    canvas.on('object:removed', () => this.checkPlaceholder());
                },

                setActive(obj) {
                    this.activeObject = obj;
                    if (this.isText(obj)) {
                        this.textStyle.fill = obj.fill;
                        this.textStyle.fontFamily = obj.fontFamily;
                        this.textStyle.fontSize = obj.fontSize * obj.scaleX; // approximate scaled font size
                    } else {
                        this.rectStyle.fill = obj.fill;
                    }
                },
                
                clearActive() {
                    this.activeObject = null;
                },

                isText(obj) {
                    return obj && (obj.type === 'text' || obj.type === 'i-text');
                },

                checkPlaceholder() {
                    if (!canvas) {
                        this.hasPlaceholderState = false;
                        return;
                    }
                    const objects = canvas.getObjects();
                    this.hasPlaceholderState = objects.some(obj => this.isText(obj));
                },

                updateActiveObject() {
                    if (!this.activeObject) return;
                    
                    if (this.isText(this.activeObject)) {
                        this.activeObject.set({
                            fill: this.textStyle.fill,
                            fontFamily: this.textStyle.fontFamily,
                            fontSize: parseInt(this.textStyle.fontSize),
                            scaleX: 1, // reset scale when changing font size directly
                            scaleY: 1
                        });
                    } else {
                        this.activeObject.set({
                            fill: this.rectStyle.fill
                        });
                    }
                    canvas.renderAll();
                },

                addPlaceholderText() {
                    if (!this.hasBackground) return window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Please upload a template image first.', type: 'error' } }));
                    
                    // Allow only one text object
                    const existingText = canvas.getObjects().find(o => this.isText(o));
                    if (existingText) {
                        return window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'You already have a placeholder text. Adjust that one or delete it first.', type: 'error' } }));
                    }
                    
                    const text = new fabric.IText("{{Name}}", {
                        left: canvas.width / 2 - 50,
                        top: canvas.height / 2 - 20,
                        fontFamily: this.textStyle.fontFamily,
                        fill: this.textStyle.fill,
                        fontSize: this.textStyle.fontSize,
                        editable: false // Not editable since it's just a placeholder
                    });
                    canvas.add(text);
                    text.bringToFront();
                    canvas.setActiveObject(text);
                },

                addEraserBlock() {
                    if (!this.hasBackground) return window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Please upload a template image first.', type: 'error' } }));
                    
                    const rect = new fabric.Rect({
                        left: canvas.width / 2 - 50,
                        top: canvas.height / 2 - 25,
                        width: 200,
                        height: 50,
                        fill: this.rectStyle.fill,
                        strokeWidth: 0
                    });
                    canvas.add(rect);
                    rect.sendToBack();
                    canvas.setActiveObject(rect);
                },

                handleDataUpload(e) {
                    const file = e.target.files[0];
                    if (!file) return;
                    this.dataFile = file;
                    this.dataFileName = file.name;
                    this.statusMessage = '';
                    
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                        const data = ev.target.result;
                        const workbook = XLSX.read(data, {type: 'binary'});
                        const firstSheetName = workbook.SheetNames[0];
                        const worksheet = workbook.Sheets[firstSheetName];
                        const json = XLSX.utils.sheet_to_json(worksheet);
                        
                        this.parsedNames = [];
                        for (const row of json) {
                            const keys = Object.keys(row);
                            const nameKey = keys.find(k => k.toLowerCase() === 'name') || keys[0];
                            if (row[nameKey]) {
                                this.parsedNames.push(row[nameKey].toString().trim());
                            }
                        }
                    };
                    reader.readAsBinaryString(file);
                },

                clearDataFile() {
                    this.dataFile = null;
                    this.dataFileName = '';
                    this.parsedNames = [];
                    const input = document.getElementById('dataInput');
                    if (input) input.value = '';
                },

                async runBatch() {
                    if (!this.canRun) return;
                    
                    this.isGenerating = true;
                    this.statusMessage = '';
                    this.statusError = false;
                    
                    // Gather config from canvas
                    const objects = canvas.getObjects();
                    const textObj = objects.find(o => this.isText(o));
                    const rectObjs = objects.filter(o => !this.isText(o));
                    
                    const config = {
                        canvasWidth: canvas.width,
                        canvasHeight: canvas.height,
                        placeholder: {
                            left: textObj.left,
                            top: textObj.top,
                            fontSize: textObj.fontSize * textObj.scaleX,
                            fontFamily: textObj.fontFamily,
                            fill: textObj.fill
                        },
                        erasers: rectObjs.map(r => ({
                            left: r.left,
                            top: r.top,
                            width: r.width * r.scaleX,
                            height: r.height * r.scaleY,
                            fill: r.fill
                        }))
                    };
                    
                    // Convert background image to a standard PNG Base64 string
                    const bgImg = canvas.backgroundImage;
                    const tempCanvas = document.createElement('canvas');
                    tempCanvas.width = canvas.width;
                    tempCanvas.height = canvas.height;
                    const tCtx = tempCanvas.getContext('2d');
                    tCtx.drawImage(bgImg.getElement(), 0, 0, tempCanvas.width, tempCanvas.height);
                    
                    const templateBase64 = tempCanvas.toDataURL('image/png');
                    
                    const payload = {
                        templateBase64: templateBase64,
                        names: this.parsedNames,
                        config: config
                    };
                    
                    try {
                        const response = await fetch('/api/generate-batch', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify(payload)
                        });
                        
                        if (!response.ok) {
                            const result = await response.json();
                            throw new Error(result.error || 'Failed to generate batch.');
                        }
                        
                        // Read streaming NDJSON response
                        const reader = response.body.getReader();
                        const decoder = new TextDecoder();
                        let buffer = '';
                        
                        while (true) {
                            const {done, value} = await reader.read();
                            if (done) break;
                            
                            buffer += decoder.decode(value, {stream: true});
                            const lines = buffer.split('\n');
                            // Keep the last partial line in the buffer
                            buffer = lines.pop();
                            
                            for (const line of lines) {
                                if (line.trim()) {
                                    const data = JSON.parse(line);
                                    if (data.progress) {
                                        this.generationProgress = (data.current / data.total) * 100;
                                    } else if (data.success) {
                                        this.statusMessage = data.message;
                                        this.statusError = false;
                                        window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: 'Batch Generation Complete!', type: 'success' } }));
                                    } else if (data.error) {
                                        throw new Error(data.error);
                                    }
                                }
                            }
                        }
                    } catch (err) {
                        this.statusMessage = err.message;
                        this.statusError = true;
                        window.dispatchEvent(new CustomEvent('show-toast', { detail: { message: err.message, type: 'error' } }));
                    } finally {
                        this.isGenerating = false;
                        this.generationProgress = 0;
                    }
                }
            }));
        });
