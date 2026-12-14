<div align="center">

# Embedded Vision Studio

**Visual Flow IDE, Hardware Digital Twin, and Live USB Debugger for OpenMV on WeAct STM32H743VIT6**

[![React](https://img.shields.io/badge/React-19.0-61DAFB?style=flat-square&logo=react&logoColor=111827)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![TensorFlow.js](https://img.shields.io/badge/TensorFlow.js-Real_Training-FF6F00?style=flat-square&logo=tensorflow&logoColor=white)](https://www.tensorflow.org/js)
[![OpenMV](https://img.shields.io/badge/OpenMV_Firmware-v4.4.1-F3CC38?style=flat-square&logoColor=111827)](https://openmv.io/)
[![MCU](https://img.shields.io/badge/MCU-STM32H743VIT6_480MHz-03234B?style=flat-square&logo=stmicroelectronics&logoColor=white)](https://www.st.com/)
[![Web Serial](https://img.shields.io/badge/Transport-Web_Serial_USBDBG-16A34A?style=flat-square)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API)
[![License](https://img.shields.io/badge/License-Apache_2.0-4B5563?style=flat-square)](./LICENSE)

<br />

<img src="./docs/screenshot-main.png" alt="Embedded Vision Studio — Visual Flow IDE & Digital Twin" width="100%" />

<br />

<img src="./docs/screenshot-train-ml.png" alt="Embedded Vision Studio — TensorFlow Lite Training & STM32H7 CMSIS-NN Optimization Studio" width="100%" />

<br />

<img src="./docs/screenshot-ai-assistant.png" alt="Embedded Vision Studio — AI Pipeline & Hardware Assistant" width="100%" />

</div>

---

## Overview

**Embedded Vision Studio** is a browser-based visual development and Edge-ML training environment engineered for the **WeAct Studio STM32H743VIT6** board running **OpenMV Firmware v4.4.1**. It combines an interactive 2×21 dual-row PCB pinout digital twin, a 56-block node-graph flow editor, a deterministic 1:1 MicroPython compiler, an Edge Impulse & Teachable Machine-style **TensorFlow Lite Training & STM32H7 CMSIS-NN Optimization Studio**, a double-buffered USB framebuffer video viewer, and direct STM32H743 peripheral Read/Write & flash deployment over Chrome/Edge Web Serial.

### Core Capabilities

- **56 OpenMV v4.4.1 Visual Blocks** across 8 categories: `SOURCES`, `AI & DEEP LEARNING` (TFLite Micro, FOMO Object Detection, Image Classification, Face Detection/Recognition, MoveNet Pose Estimation, Semantic Segmentation, Built-in Person Detector), `TRACKING & ANALYTICS` (Multi-Object Centroid Tracker, Line Crossing Counter, Polygon Zone Counter, LAB Color Blob Tracker, Optical Flow, Keypoints, NCC Template Matching, Motion Diff), `IMAGE PROCESSING` (Preprocessing, Binary Threshold, Morphology, Canny Edges, Spatial Filters, Gamma/Color, Warp/Rotation, Crop/Resize, Hough Lines/Circles/Rects, AprilTags, QR/Barcode, Line Regression), `DISPLAY & OSD`, `PERIPHERALS & COMM`, `GPIO & HARDWARE`, and `LOGIC & CONTROL`.
- **In-Browser TensorFlow Lite Training Studio (`Train ML`)**: Train real `@tensorflow/tfjs` models for **Image Classification**, **Object Detection (Edge Impulse FOMO)** with interactive bounding-box labeling, and **Pose Estimation (Keypoint Heatmaps)** with interactive skeleton annotation — capturing real samples directly from Webcam, connected OpenMV STM32H743 USB stream, or uploaded images.
- **STM32H743 ARM CMSIS-NN Hardware Optimization & TFLite v3 Compiler**: Performs real representative-dataset activation calibration, per-channel symmetric **INT8** weight quantization (`arm_convolve_wrapper_s8`, `arm_depthwise_conv_s8_opt`, `arm_convolve_1x1_s8_fast`, `arm_fully_connected_s8`, `arm_softmax_s8` Cortex-M7 SIMD kernels), **FP16** compression, magnitude weight pruning, 32-byte D-Cache AXI SRAM arena profiling, and verified `TFL3` Schema v3 FlatBuffer binary compilation + direct `/sd/` flash deploy & Flow Graph sync.
- **1:1 Visual-to-MicroPython Compiler**: Topologically sorts the node DAG, validates port connections and pin conflicts, and compiles every node block into executable OpenMV v4.4.1 MicroPython (`main.py`) with line-range highlighting in **Node Graph**, **Split**, and **Code** views.
- **AI Pipeline & Hardware Assistant**: Dockable chat panel backed by a server-side `@google/genai` endpoint (`POST /api/ai/chat`) equipped with the live **56-block OpenMV v4.4.1 Knowledge Graph**, port interconnection DAG rules, **WeAct STM32H743VIT6** pinout specs, and live Serial Monitor telemetry. Synthesizes auto-laid-out flow pipelines directly onto the canvas, audits pin conflicts, transmits/reads serial REPL commands, executes live GPIO/ADC/PWM/I2C/`/sd` I/O, and triggers `main.py` flash deploys.
- **Official OpenMV `usbdbg` Binary Protocol & Live Hardware I/O**: Implements OpenMV's USB VCP debug command frame protocol (`0x30` magic framing) for double-buffered 512 KB framebuffer capture, stdout streaming, 1-click `main.py` & `.tflite` flash deployment, and real-time GPIO / ADC / PWM / I2C / MicroSD RPCs.

---

## Project Structure

```text
.
├── docs/
│   ├── screenshot-main.png           # Full-screen Visual Flow IDE capture
│   └── screenshot-train-ml.png       # Full-screen TFLite Training & STM32H7 Optimizer capture
├── index.html                        # App entry HTML & font/meta configuration
├── metadata.json                     # App manifest & hardware permissions
├── package.json                      # Dependencies & build/lint scripts
├── tsconfig.json                     # TypeScript compiler configuration
├── vite.config.ts                    # Vite + React + Tailwind v4 bundler config
└── src/
    ├── main.tsx                      # React 19 root mount
    ├── App.tsx                       # IDE state orchestration, USB transport & deploy flows
    ├── index.css                     # Tailwind v4 entrypoint & canvas dot-grid theme
    ├── types/
    │   ├── studio.ts                 # Graph, pinout, telemetry, histogram & device types
    │   └── web-serial.d.ts           # Strict Web Serial API TypeScript declarations
    ├── data/
    │   ├── nodeCatalog.ts            # 56 OpenMV v4.4.1 node definitions & default topology
    │   └── stm32h743Pinout.ts        # WeAct STM32H743VIT6 2×21 dual-row pin definitions
    ├── compiler/
    │   └── micropythonCompiler.ts    # Topological DAG validator & 1:1 MicroPython codegen
    ├── ml/
    │   ├── types.ts                  # Dataset, annotation, STM32H7 profile & TFLite artifact types
    │   ├── tfTrainer.ts              # Real TF.js Classification / FOMO / Pose training & inference
    │   └── tfliteSerializer.ts       # TFLite v3 FlatBuffer compiler, INT8 quantizer & H7 profiler
    ├── hardware/
    │   ├── openmvProtocol.ts         # OpenMV USBDBG binary protocol, Raw REPL & flash deploy
    │   ├── peripheralRpc.ts          # Live STM32H743 GPIO / ADC / PWM / I2C / SD & binary deploy RPCs
    │   └── visionProcessor.ts        # Real-time RGB histogram & overlay canvas pipeline
    └── components/
        ├── StudioHeader.tsx          # Top menu bar, view switcher, deploy/run & USB connect
        ├── PinoutPanel.tsx           # Interactive STM32H743 PCB digital twin & live I/O panel
        ├── NodeLibrary.tsx           # Searchable 56-block catalog sidebar (drag or click)
        ├── FlowCanvas.tsx            # Auto-fitting pan/zoom DAG editor & inline node inspector
        ├── CodeEditorPanel.tsx       # 1:1 MicroPython viewer/editor with block line mapping
        ├── MlTrainingStudio.tsx      # Edge Impulse + Teachable Machine TFLite training & optimizer UI
        ├── ConsolePanel.tsx          # System Log, live Serial Monitor & graph problem diagnostics
        └── VideoStreamPanel.tsx      # Double-buffered USB video stream, snapshots & RGB histogram
```

---

## System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend IDE Workspace (React 19 + TypeScript)"]
        direction LR
        PIN["PinoutPanel\nSTM32H743 2×21 Digital Twin\n& Live Peripheral I/O"]
        LIB["NodeLibrary\n56 OpenMV v4.4.1 Blocks"]
        CANVAS["FlowCanvas\nInteractive DAG Editor\n& Node Inspector"]
        CODE["CodeEditorPanel\n1:1 MicroPython View\n& Line Mapping"]
        VIDEO["VideoStreamPanel\nrAF Frame Presenter\n& RGB Histogram"]
        CONSOLE["ConsolePanel\nSerial Monitor & Problems"]
    end

    subgraph COMPILER["Compilation & Diagnostics Engine"]
        DAG["micropythonCompiler.ts\nTopological Sort · Cycle/Pin Validation\n1:1 OpenMV v4.4.1 Codegen (main.py)"]
    end

    subgraph TRANSPORT["Browser Hardware Transport Layer"]
        OMV["openmvProtocol.ts\nOpenMV USBDBG (0x30 Framing)\n512KB Double-Buffered Framebuffer\nMicroPython Raw REPL & Flash Deploy"]
        RPC["peripheralRpc.ts\nGPIO · ADC · PWM · I2C · /sd RPCs"]
        UVC["MediaDevices UVC\nStandard USB Camera Stream"]
        VIS["visionProcessor.ts\nCanvas Overlay & Live RGB Histogram"]
    end

    subgraph HW["Target Hardware — WeAct Studio STM32H743VIT6"]
        MCU["ARM Cortex-M7 @ 480 MHz\n2MB Flash · 1MB SRAM\nOpenMV Firmware v4.4.1"]
        PERIPH["24-pin DCMI Camera (OV5640/OV2640)\n0.96″ ST7789 SPI4 TFT · SDMMC1 MicroSD\nGPIO · ADC · TIM PWM · I2C · SPI · UART"]
    end

    LIB -->|"Add / Drag Node"| CANVAS
    PIN <-->|"Bound Pins & Resources"| CANVAS
    CANVAS -->|"Nodes + Edges + Pin Config"| DAG
    DAG -->|"Compiled main.py + Line Ranges"| CODE
    DAG -->|"Graph Problems"| CONSOLE

    CODE -->|"Run / Deploy main.py"| OMV
    PIN -->|"Read/Write Hardware RPC"| RPC
    RPC -->|"Raw REPL / Exec"| OMV
    OMV <-->|"Web Serial API (USB Type-C VCP)"| MCU
    MCU <--> PERIPH

    OMV -->|"Buffered JPEG / RGB565 Frames"| VIS
    UVC -->|"Video Frame Capture"| VIS
    VIS -->|"Rendered Canvas + Histogram"| VIDEO
    VIS -->|"Live Stage Thumbnails"| CANVAS
    OMV -->|"TX/RX Stdout & REPL"| CONSOLE
```

### Architecture Layers

1. **Workspace UI Layer (`src/components/`)**: Three-column IDE layout keeping the hardware pinout configurator on the left, the node library + visual flow canvas (or split/full MicroPython editor) + serial console in the center, and the buffered USB video stream + real-time RGB histogram on the right.
2. **1:1 Compilation Layer (`src/compiler/micropythonCompiler.ts`)**: Converts the current DAG and active pinout bindings into syntax-clean OpenMV v4.4.1 MicroPython using Kahn's topological sort, emitting deterministic variable bindings, per-node line ranges, and conflict diagnostics.
3. **Hardware Transport & Vision Layer (`src/hardware/`)**:
   - `openmvProtocol.ts` drives the official OpenMV `usbdbg.h` binary protocol over the Web Serial API (polling `USBDBG_FB_SIZE` / `USBDBG_FB_DUMP` into a double-buffered `Uint8Array` ring to avoid frame tearing, plus `USBDBG_SCRIPT_EXEC`, `USBDBG_SCRIPT_STOP`, `USBDBG_TX_BUF`, and `USBDBG_SYS_RESET`), and supports standard MicroPython Raw REPL for direct flash writes.
   - `peripheralRpc.ts` executes atomic MicroPython snippets on the connected STM32H743 to read/write GPIO states, sample ADC channels, update hardware timer PWM frequency/duty, scan I2C buses, and list `/sd` files.
   - `visionProcessor.ts` computes real pixel histograms and renders HUD overlays (tracking reticles, grid, FPS) directly onto the `<canvas>` presenter.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **UI Framework** | React 19, TypeScript | Component architecture, strict typing, hooks-based state |
| **Build Tooling** | Vite 8, `@vitejs/plugin-react` | Fast HMR dev server and optimized production bundling |
| **Styling & Icons** | Tailwind CSS v4, Lucide React | Utility styling, dot-grid canvas, crisp IDE iconography |
| **Edge ML Engine** | TensorFlow.js (`@tensorflow/tfjs`) + Custom TFLite v3 FlatBuffer Compiler | Real in-browser Classification / FOMO / Pose training, INT8 CMSIS-NN quantization, pruning & `.tflite` binary serialization |
| **AI Pipeline Assistant** | Express + `@google/genai` (server-side) | Knowledge-graph-grounded OpenMV pipeline synthesis, pin conflict auditing, serial diagnostics & flash actions |
| **Hardware I/O** | Web Serial API (`navigator.serial`) | Direct USB VCP OpenMV `usbdbg` protocol, MicroPython Raw REPL & chunked binary flash deploy |
| **Video Capture** | MediaDevices API (`getUserMedia`) & HTML5 Canvas 2D | USB UVC capture, double-buffered JPEG/RGB565 decode, PNG/WebM recording |
| **Target Firmware** | OpenMV v4.4.1 (MicroPython) | `sensor`, `image`, `tf`, `mjpeg`, `display`, `pyb`, `machine`, `os` |
| **Target Board** | WeAct Studio STM32H743VIT6 | ARM Cortex-M7 @ 480 MHz, 2 MB Flash, 1 MB SRAM, 2×21 headers |

---

## How to Build

### Prerequisites

- **Node.js** `>= 20.x` and **npm** `>= 10.x`
- **Chromium-based browser** (Google Chrome or Microsoft Edge) for **Web Serial API** USB hardware access (`localhost` or HTTPS required)

### Local Development

```bash
# 1. Install dependencies
npm install

# 2. Start the development server on http://localhost:3000
npm run dev
```

### Type-Checking & Production Bundle

```bash
# Run strict TypeScript validation (zero emit)
npm run lint

# Build the production static bundle into ./dist
npm run build

# Preview the production bundle locally
npm run preview
```

---

## How to Deploy

### 1. Deploy the Web Application

Embedded Vision Studio compiles to a self-contained static SPA in `dist/`. Because the Web Serial API requires a **secure context (HTTPS)** outside `localhost`, deploy `dist/` to any HTTPS static host or container runtime:

- **Static Hosting (Cloudflare Pages, Vercel, Netlify, GitHub Pages)**:
  - Build command: `npm run build`
  - Output directory: `dist`
- **Container / Cloud Run**: Serve `dist/` with Nginx, Caddy, or `vite preview --host 0.0.0.0 --port 8080` behind TLS.

### 2. Deploy Compiled `main.py` to WeAct STM32H743VIT6 Hardware

1. Flash **OpenMV Firmware v4.4.1** for **WeAct STM32H743** onto your board and connect it via USB Type-C.
2. Open **Embedded Vision Studio** in Chrome or Edge.
3. Click **Connect → OpenMV USB VCP (Web Serial)** (or **MicroPython REPL Serial**) and select the STM32 Virtual COM Port.
4. Build or edit your vision pipeline on the flow canvas and verify the generated script in **Split** or **Code** view.
5. Click **Run** to stream live execution + USB framebuffer video, or click **Deploy** (or **Board → Deploy main.py & Reboot Standalone**) to write the compiled `main.py` directly into the STM32H743 onboard flash filesystem so it runs autonomously on power-up.

---

<div align="center">
  <sub>Built for WeAct Studio STM32H743VIT6 · OpenMV Firmware v4.4.1</sub>
</div>
