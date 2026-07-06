const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { createCanvas, loadImage, registerFont } = require('canvas');

const app = express();
const port = 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(cors());
app.use(express.static('public'));
app.use('/output', express.static(path.join(__dirname, 'output')));
app.use(express.json({ limit: '50mb' }));

app.get('/', (req, res) => {
    res.render('index');
});

// Ensure output directory exists
const outputDir = path.join(__dirname, 'output');
if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir);
}

// API endpoint to handle the generation via JSON payload
app.post('/api/generate-batch', async (req, res) => {
    try {
        const { templateBase64, names, config } = req.body;

        if (!templateBase64 || !names || !config) {
            return res.status(400).json({ error: 'Missing required data: templateBase64, names, or config.' });
        }

        if (names.length === 0) {
            return res.status(400).json({ error: 'No names provided in the payload.' });
        }

        // Load the template image directly from the base64 string
        // This is 100% foolproof and avoids all Windows file path/format issues with node-canvas!
        const baseImage = await loadImage(templateBase64);
        
        const canvasWidth = config.canvasWidth || baseImage.width;
        const canvasHeight = config.canvasHeight || baseImage.height;

        // Create a timestamped subfolder for this batch
        const now = new Date();
        const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`;
        const batchOutputDir = path.join(outputDir, timestamp);
        if (!fs.existsSync(batchOutputDir)) {
            fs.mkdirSync(batchOutputDir);
        }

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Transfer-Encoding', 'chunked');

        // Process each name
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            
            // Create canvas at the size the user edited it at
            const canvas = createCanvas(canvasWidth, canvasHeight);
            const ctx = canvas.getContext('2d');

            // Draw base template scaled to canvas size
            ctx.drawImage(baseImage, 0, 0, canvasWidth, canvasHeight);

            // Draw Eraser Blocks
            if (config.erasers && config.erasers.length > 0) {
                config.erasers.forEach(eraser => {
                    ctx.fillStyle = eraser.fill || '#ffffff';
                    ctx.fillRect(eraser.left, eraser.top, eraser.width, eraser.height);
                });
            }

            // Draw Text
            if (config.placeholder) {
                const p = config.placeholder;
                ctx.font = `${p.fontSize}px "${p.fontFamily || 'Arial'}"`;
                ctx.fillStyle = p.fill || '#000000';
                
                // Note: Fabric.js left/top might be the bounding box. 
                // We will just draw text at the left/top coordinates with top-left baseline alignment 
                // since Fabric.js text by default originates from the top-left if originX/originY are not set.
                ctx.textAlign = 'left'; 
                ctx.textBaseline = 'top';
                ctx.fillText(name, p.left, p.top);
            }

            // Save locally
            const safeName = name.replace(/[^a-zA-Z0-9]/g, '_');
            const outputPath = path.join(batchOutputDir, `image_${i + 1}_${safeName}.png`);
            
            const buffer = canvas.toBuffer('image/png');
            fs.writeFileSync(outputPath, buffer);

            // Send progress update
            res.write(JSON.stringify({ progress: true, current: i + 1, total: names.length }) + '\n');
            if (res.flush) res.flush();

            // Yield to the event loop to ensure the chunk is flushed to the network immediately
            await new Promise(resolve => setTimeout(resolve, 0));
        }

        res.write(JSON.stringify({ success: true, message: `Successfully generated ${names.length} images in output/${timestamp}/` }) + '\n');
        res.end();

    } catch (error) {
        console.error('Error generating images:', error);
        res.status(500).json({ error: 'An error occurred during batch generation: ' + error.message });
    }
});

// API endpoint to list all generated output folders and their images
app.get('/api/outputs', (req, res) => {
    try {
        if (!fs.existsSync(outputDir)) {
            return res.json([]);
        }
        
        const folders = fs.readdirSync(outputDir, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name)
            .sort((a, b) => b.localeCompare(a)); // Sort newest first
            
        const results = folders.map(folder => {
            const folderPath = path.join(outputDir, folder);
            const images = fs.readdirSync(folderPath)
                .filter(file => file.endsWith('.png') || file.endsWith('.jpg'))
                .map(file => `/output/${folder}/${file}`);
            return {
                folder: folder,
                images: images
            };
        });
        
        res.json(results);
    } catch (err) {
        console.error('Error reading outputs:', err);
        res.status(500).json({ error: 'Failed to list outputs' });
    }
});

// API endpoint to delete a batch folder
app.delete('/api/outputs/:folder', (req, res) => {
    try {
        const folder = req.params.folder;
        // Validate folder name to prevent path traversal
        if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) {
            return res.status(400).json({ error: 'Invalid folder name' });
        }
        
        const folderPath = path.join(outputDir, folder);
        if (fs.existsSync(folderPath)) {
            // Recursive delete directory
            fs.rmSync(folderPath, { recursive: true, force: true });
            res.json({ success: true, message: 'Folder deleted successfully' });
        } else {
            res.status(404).json({ error: 'Folder not found' });
        }
    } catch (err) {
        console.error('Error deleting folder:', err);
        res.status(500).json({ error: 'Failed to delete folder' });
    }
});

// API endpoint to delete a specific image
app.delete('/api/outputs/:folder/:image', (req, res) => {
    try {
        const { folder, image } = req.params;
        // Validate to prevent path traversal
        if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\') ||
            !image || image.includes('..') || image.includes('/') || image.includes('\\')) {
            return res.status(400).json({ error: 'Invalid folder or image name' });
        }
        
        const imagePath = path.join(outputDir, folder, image);
        if (fs.existsSync(imagePath)) {
            fs.unlinkSync(imagePath);
            res.json({ success: true, message: 'Image deleted successfully' });
        } else {
            res.status(404).json({ error: 'Image not found' });
        }
    } catch (err) {
        console.error('Error deleting image:', err);
        res.status(500).json({ error: 'Failed to delete image' });
    }
});
app.listen(port, () => {
    console.log(`Server listening at http://localhost:${port}`);
});
