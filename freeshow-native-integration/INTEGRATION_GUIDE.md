# FreeShow Native Integration Guide: AutoScripture

We have created an automated installation script that safely modifies your FreeShow codebase and installs the AutoScripture tab. 

## Automated Installation

Because FreeShow's UI compilation is strict (Svelte and TypeScript), missing a type export or misplacing an import will cause invisible errors and prevent the new tab from showing up. Follow these simple steps to cleanly inject the new tab into your FreeShow application:

### Step 1: Start with a clean slate
If you previously attempted to manually follow the steps and modify `Navigation.svelte`, `tabs.ts`, or anything else—and it didn't work—please revert those files back to their original state. 
If you use Git, run this in your FreeShow folder:
```bash
git checkout .
```
*(This ensures our installer has a clean codebase to patch!)*

### Step 2: Copy the Integration file
Copy the `install.js` file from your downloaded folder directly into your main **FreeShow** project folder (e.g. `D:\FreeShow\`). 

### Step 3: Run the Installer
Open a terminal (like PowerShell or Command Prompt) and navigate to your **FreeShow** project folder. Run the installer script using Node.js:
```bash
# Make sure your terminal is inside the FreeShow directory (e.g. D:\FreeShow>)
node install.js
```
*(If you get a `MODULE_NOT_FOUND` error, ensure you have copied the `install.js` file into `D:\FreeShow\` and you are currently in that directory in your terminal).*

### Step 4: Restart your Development Server
If you already had the server or terminal compiler running (`npm start`), **STOP the terminal (using Ctrl+C)** and start it again so the new TypeScript definitions and components load successfully without caching issues.

```bash
npm start
```

You will now see the **Auto Scripture** button pop up in the main drawer tools on the left!

---

### Troubleshooting

**Error:** `Cannot find package 'vite'` or `Could not copy PDF worker file: Error: ENOENT`
**Solution:** This means your FreeShow repository hasn't downloaded its dependencies yet. Before you can start FreeShow, you must run:
```bash
npm install
```
Once the installation finishes, you can safely run `npm start` again!

---

### Understanding the automated changes:
If you are wondering what `install.js` modifies inside FreeShow to make this work:
1. Copies `AutoScriptureTab.svelte` safely into `src/frontend/components/drawer/bible/`.
2. Registers `"autoscripture"` as a valid tab ID in `src/frontend/values/tabs.ts`.
3. Adds the TypeScript mapping to `src/types/Tabs.ts`.
4. Stitches the new component and ID into both `src/frontend/components/drawer/Content.svelte` and `Navigation.svelte`.
