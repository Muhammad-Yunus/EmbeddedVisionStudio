<div align="center">

<img src="./public/app-icon.svg" alt="Embedded Vision Studio" width="96" height="96" />

# Embedded Vision Studio

**Visual Flow IDE, Hardware Digital Twin, and Live USB Debugger for OpenMV on WeAct STM32H743VIT6**

[![React](https://img.shields.io/badge/React-19.0-61DAFB?style=flat-square&logo=react&logoColor=111827)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![SQLite](https://img.shields.io/badge/Persistence-Server_SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)](./server/projectsDb.ts)
[![TensorFlow.js](https://img.shields.io/badge/TensorFlow.js-Real_Training-FF6F00?style=flat-square&logo=tensorflow&logoColor=white)](https://www.tensorflow.org/js)
[![OpenMV](https://img.shields.io/badge/OpenMV_Firmware-v4.4.1-F3CC38?style=flat-square&logoColor=111827)](https://openmv.io/)
[![Presets](https://img.shields.io/badge/Presets-21_Projects_(56%2F56_Blocks)-2B2B2E?style=flat-square)](./src/data/projectPresets.ts)
[![AI Assistant](https://img.shields.io/badge/AI_Assistant-Express_%2B_GenAI-7C3AED?style=flat-square)](./server.ts)
[![MCU](https://img.shields.io/badge/MCU-STM32H743VIT6_480MHz-03234B?style=flat-square&logo=stmicroelectronics&logoColor=white)](https://www.st.com/)
[![Web Serial](https://img.shields.io/badge/Transport-Web_Serial_USBDBG-16A34A?style=flat-square)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API)
[![License](https://img.shields.io/badge/License-Apache_2.0-4B5563?style=flat-square)](./LICENSE)

<br />

<img src="./docs/screenshot-live-red.png" alt="Embedded Vision Studio — Live Node Flow IDE, Red FOMO Detection (68%), Dynamic Custom Drawing & STM32H743 ST7735 Twin" width="100%" />
<sub><b>Node Flow IDE (Live Hardware)</b> — FOMO Object Detection + Custom Drawing dynamic red rule (<code>Red 68%</code>) mirrored on the 0.96″ ST7735 twin &amp; USB Debug Stream</sub>

<br /><br />

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./docs/screenshot-live-blue.png" alt="Embedded Vision Studio — Live Blue FOMO Detection (70%) with Dynamic Color Rule Switching" width="100%" /><br />
      <sub><b>Dynamic Color Rules (Live Hardware)</b> — Automatic blue corner brackets &amp; label rule (<code>Blue 70%</code>) synced 1:1 with OpenMV v4.4.1 on STM32H743</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./docs/screenshot-split-view.png" alt="Embedded Vision Studio — Split View: Visual Flow Graph, 1:1 Synced MicroPython main.py & Live USB Stream" width="100%" /><br />
      <sub><b>Split View</b> — Visual Flow Graph side-by-side with 1:1 compiled <code>main.py</code> MicroPython &amp; live detection stream</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./docs/screenshot-code-view.png" alt="Embedded Vision Studio — Full Code Editor View: Syntax-Highlighted main.py & One-Click Deploy" width="100%" /><br />
      <sub><b>Code View</b> — Full syntax-highlighted <code>main.py</code> (OV7670 ISP init, <code>tf.load</code>, Custom Drawing &amp; ST7735 LCD) with one-click flash deploy</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./docs/screenshot-train-labels.png" alt="Embedded Vision Studio — Train ML Step 1: Interactive FOMO Bounding-Box Annotator" width="100%" /><br />
      <sub><b>Train ML · Data &amp; Labels</b> — Real OpenMV frame capture &amp; interactive FOMO bounding-box annotator (55 labeled frames)</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./docs/screenshot-train-impulse.png" alt="Embedded Vision Studio — Train ML Step 2: Real TF.js Impulse Design & Validation Curves" width="100%" /><br />
      <sub><b>Train ML · Impulse &amp; Train</b> — Real in-browser TF.js training curves, feasibility estimate &amp; FOMO validation (F1 <code>81.5%</code>)</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./docs/screenshot-train-optimize.png" alt="Embedded Vision Studio — Train ML Step 3: STM32H743 CMSIS-NN INT8 Optimization & TFL3 FlatBuffer Audit" width="100%" /><br />
      <sub><b>Train ML · STM32H7 Optimize</b> — Verified <code>TFL3 v3</code> FlatBuffer, INT8 CMSIS-NN quantization (<code>9.8 KB</code> Flash, <code>2.5 ms</code> @ 480 MHz) &amp; layer audit</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center" valign="top">
      <img src="./docs/hardware-inference-stm32h743.png" alt="Live On-Device Inference on WeAct Studio Mini STM32H743VIT6 running OpenMV v4.4.1 with ST7735 0.96-inch TFT LCD" width="55%" /><br />
      <sub><b>On-Device Hardware Proof</b> — Live FOMO inference running directly on the <b>WeAct Studio Mini STM32H743VIT6</b> (OpenMV v4.4.1 + MicroSD) with red corner-bracket overlay rendered on the onboard 0.96″ ST7735 LCD</sub>
    </td>
  </tr>
</table>

</div>

---

## Overview

**Embedded Vision Studio** is a full-stack visual development, Edge-ML training, and AI-assisted embedded vision environment engineered for the **WeAct Studio STM32H743VIT6** board running **OpenMV Firmware v4.4.1**. It combines an interactive 2×21 dual-row PCB pinout digital twin with an embedded **0.96" ST7735 160×80 SPI4 onboard LCD twin**, a 56-block node-graph flow editor with **21 production preset projects (100% real OpenMV v4.4.1 block coverage)**, a docked **Block Properties** inspector with hardware-filtered dropdown selectors, a syntax-highlighted **1:1 MicroPython compiler & unmapped custom-code validator**, **server-side SQLite project persistence**, an Edge Impulse & Teachable Machine-style **TensorFlow Lite Training & STM32H7 CMSIS-NN Optimization Studio**, a knowledge-graph-backed **AI Pipeline & Hardware Assistant**, a double-buffered USB framebuffer video viewer, a built-in **WebUSB DFU OpenMV v4.4.1 Firmware Flasher**, and direct STM32H743 peripheral Read/Write & flash deployment over Chrome/Edge Web Serial.

### Core Capabilities

- **56 Verified OpenMV v4.4.1 Visual Blocks (Zero Dummy Blocks)** across 8 categories: `SOURCES`, `AI & DEEP LEARNING` (TFLite Micro, FOMO Object Detection, Image Classification, Face Detection/Recognition, MoveNet Pose Estimation, Semantic Segmentation, Built-in Person Detector), `TRACKING & ANALYTICS` (Multi-Object Centroid Tracker, Line Crossing Counter, Polygon Zone Counter, LAB Color Blob Tracker, Optical Flow, Keypoints, NCC Template Matching, Motion Diff), `IMAGE PROCESSING` (Preprocessing, Binary Threshold, Morphology, Canny Edges, Spatial Filters, Gamma/Color, Warp/Rotation, Crop/Resize, Hough Lines/Circles/Rects, AprilTags, QR/Barcode, Line Regression), `DISPLAY & OSD`, `PERIPHERALS & COMM`, `GPIO & HARDWARE`, and `LOGIC & CONTROL`. Every block compiles to executable OpenMV v4.4.1 MicroPython with `tf.load_builtin_model` tuple handling, automatic grayscale conversion for Haar/LBP/Keypoints/Template Matching, RGB565 6-tuple vs Grayscale 2-tuple thresholds, ROI clamping, reference-counted fan-out `.copy()` isolation, native 12-bit STM32 ADC scaling (`0–4095 → 0–3300 mV`), and safe `/sd` checks.
- **Interactive WeAct STM32H743VIT6 Digital Twin & 0.96" ST7735 LCD Twin**: Renders the exact 2×21 dual-row pinout with live GPIO/ADC/PWM/I2C1 (`PB8`/`PB9`)/SPI/SD/DCMI bindings plus a real-time **0.96" ST7735 160×80 [SPI4 · PE10–PE14]** virtual LCD fitted directly inside the PCB screen frame, mirroring live camera video, upstream node frames, and `draw_string` overlays with an expandable 2× preview.
- **Docked Block Properties Inspector & Hardware-Typed Dropdowns**: Double-click any canvas block to configure it in the right dock (`Video Stream` | `Block Properties` — auto-switching from `Video Stream` when double-clicked). Replaces error-prone free-text and unbounded numeric inputs with **78 typed dropdown/select controls** and **25 boolean toggles** across all 56 blocks, STM32H743 capability-filtered pin lists (ADC-only pins for `adc_input`, hardware `TIMx` PWM pins for `pwm_buzzer`/`servo_controller` with automatic timer/channel and `boundPins` synchronization), bounded numeric inputs, and optional `Custom` overrides for semi-custom values (I2C addresses, LAB thresholds, ROIs, logic expressions).
- **Syntax-Highlighted MicroPython Editor & Strict 1:1 Block-Mapping Guard**: Lightweight pixel-aligned MicroPython/OpenMV syntax highlighting (keywords, OpenMV modules, builtins, strings, numbers, and `@node`/`@init` compiler directives) with `Tab` indentation and synchronized selected-node line highlighting in **Split** and **Code** views. Manual edits are validated in real time against the Flow Graph: recognized block-parameter edits offer one-click **Sync ke Block**, while unmapped custom code without a block representation triggers a blocking error banner, red gutter/line markers, `Problems` diagnostics, Run/Deploy lockout, and one-click **Resync 1:1**.
- **Server-Side SQLite Project Persistence & Project Manager**: Uses server-side SQLite (`node:sqlite` stored in `data/studio.db`) via REST APIs (`/api/projects/*`) with zero browser `localStorage`/`IndexedDB` dependency. Supports creating blank projects, saving snapshots, switching active workspaces, renaming, duplicating, deleting, and automatic persistence of graphs, pins, custom scripts, and active presets.
- **21 Production Project Presets (`56/56` Block Coverage)**: Built-in searchable **Preset Gallery** (`Presets` toolbar button or `File → Load Preset Project (21)`) spanning 6 engineering categories (`AI & Vision`, `Tracking & Analytics`, `Robotics & Control`, `Industrial Inspection`, `Security & Logging`, `Hardware & Peripherals`), starting with **#01 Simple Camera to 0.96" LCD** as the minimal default starter pipeline. Every preset auto-layouts cleanly onto the canvas, applies hardware pin overrides (`PB0` Servo `TIM3_CH3`, `PA4`/`PA5` DAC, `PB13` `SPI2_SCK`) when needed, and compiles with zero errors into verified MicroPython `main.py`.
- **In-Browser TensorFlow Lite Training Studio (`Train ML`)**: Train real `@tensorflow/tfjs` models for **Image Classification**, **Object Detection (Edge Impulse FOMO)** with interactive bounding-box labeling, **Semantic Segmentation**, and **Pose Estimation (Keypoint Heatmaps)** with interactive skeleton annotation — capturing real samples directly from Webcam, connected OpenMV STM32H743 USB stream, or uploaded images.
- **STM32H743 ARM CMSIS-NN Hardware Optimization & TFLite v3 Compiler**: Performs representative-dataset activation calibration, per-channel symmetric **INT8** weight quantization (`arm_convolve_wrapper_s8`, `arm_depthwise_conv_s8_opt`, `arm_convolve_1x1_s8_fast`, `arm_fully_connected_s8`, `arm_softmax_s8` Cortex-M7 SIMD kernels) with automatic `UINT8 → INT8` `QUANTIZE` input scaling when needed, **FP16** compression, magnitude weight pruning, 32-byte D-Cache AXI SRAM arena profiling, and verified `TFL3` Schema v3 FlatBuffer binary compilation + direct `/sd/` flash deploy & Flow Graph sync.
- **AI Pipeline & Hardware Assistant**: Dockable chat panel backed by a server-side `@google/genai` endpoint (`POST /api/ai/chat`) equipped with the live **56-block OpenMV v4.4.1 Knowledge Graph**, port interconnection DAG rules, **WeAct STM32H743VIT6** pinout specs, and live Serial Monitor telemetry. Synthesizes auto-laid-out flow pipelines directly onto the canvas, audits pin conflicts, transmits/reads serial REPL commands, executes live GPIO/ADC/PWM/I2C/`/sd` I/O, and triggers `main.py` flash deploys.
- **Official OpenMV `usbdbg` Binary Protocol & WebUSB DFU Firmware Flasher**: Implements OpenMV's USB VCP debug command frame protocol (`0x30` magic framing, 2-phase 6-byte USBDBG packets, `921600` baud with `12000000` fallback, `DTR=true / RTS=false`) for double-buffered 512 KB framebuffer capture, stdout streaming, 1-click `main.py` & `.tflite` flash deployment, and real-time GPIO/ADC/PWM/I2C/MicroSD RPCs. Includes a built-in **WebUSB ST DfuSe (AN3156) Firmware Flasher** (`Board → Flash OpenMV v4.4.1 (USB DFU)`) to flash the official WeAct `openmv.bin` onto Internal Flash (`0x08000000`) directly from Chrome/Edge, plus `OV5640`, `OV2640`, `OV7670 (0x76)`, and `OV7690` sensor support with full OV7670 ISP calibration (`ov7670_isp_clean`: 24MHz PLL, 16x AGC ceiling, Black-Sun OFF, Gamma/RGB565 matrix ON, and UV/byte-swap variants).

### Built-in Preset Catalog (21 Projects · 56/56 Blocks)

| # | Preset Project | Category | Key Blocks & Peripherals |
| :-: | :--- | :--- | :--- |
| **01** | Simple Camera to 0.96" LCD | AI & Vision | `camera_input`, `lcd_display` (`0.96" ST7735`, `PE10` BL Active-LOW, `ov7670_isp_clean`) |
| **02** | Smart Edge TFLite Inspector | AI & Vision | `camera_input`, `image_preprocessor`, `tflite_inference`, `decision_logic`, `push_button`, `lcd_display`, `sd_card_storage`, `sd_card_mount`, `usb_vcp_debug`, `pwm_buzzer` |
| **03** | Conveyor & Traffic FOMO Counting Line | Tracking & Analytics | `crop_resize`, `object_detection`, `object_tracker`, `counting_line`, `osd_annotator`, `lcd_display`, `sd_card_mount`, `pwm_buzzer` |
| **04** | Restricted Polygon Zone Intrusion Alert | Tracking & Analytics | `object_detection`, `polygon_zone`, `signal_latch`, `onboard_led`, `pwm_buzzer`, `sd_card_storage`, `lcd_display` |
| **05** | Biometric Face Detection & LBP Access Control | AI & Vision | `color_gamma_corr`, `face_detection`, `face_recognition`, `osd_annotator`, `threshold_comparator`, `gpio_pin`, `usb_vcp_debug` |
| **06** | Real-Time MoveNet 17-Keypoint Pose Estimation | AI & Vision | `crop_resize`, `pose_estimation`, `osd_annotator`, `lcd_display`, `uart_serial` (`PD8/PD9`), `usb_vcp_debug` |
| **07** | Industrial Defect Image Classification (QC) | AI & Vision | `spatial_filter`, `classification`, `threshold_comparator`, `osd_annotator`, `onboard_led`, `lcd_display` |
| **08** | Autonomous Drivable Semantic Segmentation | AI & Vision | `crop_resize`, `semantic_segmentation`, `morphology_filter`, `lcd_display`, `uart_serial` |
| **09** | Built-in Person Detector + MJPEG Event DVR | Security & Logging | `person_detector`, `signal_latch`, `mjpeg_recorder`, `onboard_led`, `lcd_display`, `usb_vcp_debug` |
| **10** | Autonomous Line Follower (Regression + PID Servo) | Robotics & Control | `binary_threshold`, `morphology_filter`, `line_regression`, `pid_controller`, `servo_controller` (`PB0`), `uart_serial` |
| **11** | AprilTag 6-DoF AGV Localization (CAN & UART) | Robotics & Control | `image_preprocessor`, `apriltag_detector`, `osd_annotator`, `can_bus`, `uart_serial`, `lcd_display` |
| **12** | High-Speed QR & Barcode Warehouse Scanner | Industrial Inspection | `color_gamma_corr`, `code_scanner`, `decision_logic`, `osd_annotator`, `pwm_buzzer`, `onboard_led`, `uart_serial` |
| **13** | LAB Multi-Color Blob Sorter & Tracker | Robotics & Control | `spatial_filter`, `blob_detector`, `object_tracker`, `decision_logic`, `gpio_pin`, `lcd_display` |
| **14** | Drone Hover Stabilization — Optical Flow | Robotics & Control | `optical_flow`, `threshold_comparator`, `onboard_led`, `osd_annotator`, `can_bus`, `usb_vcp_debug` |
| **15** | AGAST/FAST Keypoint Target Lock + SPI Bus | Tracking & Analytics | `keypoint_tracker`, `signal_latch`, `onboard_led`, `spi_device`, `lcd_display` |
| **16** | PCB Fiducial Perspective Warp & Template Match | Industrial Inspection | `rotation_warp`, `template_matching`, `osd_annotator`, `gpio_pin`, `sd_card_storage`, `lcd_display` |
| **17** | Smart Motion Diff Security Camera (MJPEG + JPG) | Security & Logging | `motion_diff`, `signal_latch`, `mjpeg_recorder`, `sd_card_storage`, `pwm_buzzer`, `lcd_display` |
| **18** | Machine Vision Geometry Metrology Suite | Industrial Inspection | `canny_edges`, `find_lines`, `find_circles`, `find_rects`, `lcd_display`, `usb_vcp_debug` |
| **19** | Periodic Time-Lapse Triggered Capture Station | Security & Logging | `timer_trigger`, `frame_grabber`, `color_gamma_corr`, `osd_annotator`, `sd_card_storage`, `onboard_led` |
| **20** | Offline MicroSD Video & Reference Image Analyzer | Hardware & Peripherals | `video_reader`, `image_file_loader`, `image_preprocessor`, `blob_detector`, `lcd_display`, `sd_card_mount` |
| **21** | Closed-Loop Sensor Fusion & Analog/Bus Lab | Hardware & Peripherals | `adc_input` (`PA0`), `i2c_sensor` (`PB8/PB9`), `push_button`, `timer_trigger`, `pid_controller`, `threshold_comparator`, `dac_output` (`PA5`), `servo_controller` (`PB0`), `can_bus`, `spi_device`, `sd_card_mount` |

---

## Project Structure

```text
.
├── data/
│   └── studio.db                       # Server-side SQLite project database (auto-created at runtime)
├── public/
│   └── app-icon.svg                    # Embedded Vision Studio application icon
├── docs/                               # README screenshots (live STM32H743 Node/Split/Code & Train ML captures)
├── index.html                          # App entry HTML & font/meta configuration
├── metadata.json                       # App manifest & hardware permissions
├── package.json                        # Dependencies & full-stack dev/build/lint scripts
├── server.ts                           # Express + Vite server, /api/projects/*, /api/firmware/* & /api/ai/* endpoints
├── server/
│   └── projectsDb.ts                   # Node.js built-in node:sqlite project repository & schema bootstrap
├── tsconfig.json                       # TypeScript compiler configuration
├── vite.config.ts                      # Vite + React + Tailwind v4 bundler config
└── src/
    ├── main.tsx                        # React 19 root mount
    ├── App.tsx                         # IDE state orchestration, SQLite sync, AI actions, presets & USB flows
    ├── index.css                       # Tailwind v4 entrypoint & canvas dot-grid theme
    ├── ai/
    │   └── studioKnowledge.ts          # 56-block OpenMV KG, STM32H743 specs & DAG auto-layout materializer
    ├── api/
    │   └── projectsApi.ts              # Typed REST client for server-side /api/projects/* SQLite CRUD
    ├── types/
    │   ├── studio.ts                   # Graph, pinout, project, telemetry, histogram & device types
    │   └── web-serial.d.ts             # Strict Web Serial API TypeScript declarations
    ├── utils/
    │   └── micropythonSyntax.ts        # Zero-dependency MicroPython/OpenMV line tokenizer & token theme
    ├── data/
    │   ├── blockParamSchemas.ts        # Typed dropdowns, bounded numerics & STM32H743 pin schemas (56 blocks)
    │   ├── nodeCatalog.ts              # 56 OpenMV v4.4.1 node definitions & default topology
    │   ├── projectPresets.ts           # 21 verified OpenMV v4.4.1 presets (56/56 block coverage + pin overrides)
    │   └── stm32h743Pinout.ts          # WeAct STM32H743VIT6 2×21 dual-row pin definitions
    ├── compiler/
    │   ├── micropythonCompiler.ts      # Topological DAG validator & 1:1 OpenMV v4.4.1 MicroPython codegen
    │   └── codeToBlockValidator.ts     # Manual-edit diff validator (Sync-to-Block vs unmapped custom code guard)
    ├── ml/
    │   ├── types.ts                    # Dataset, annotation, STM32H7 profile & TFLite artifact types
    │   ├── tfTrainer.ts                # Real TF.js Classification / FOMO / Segmentation / Pose training
    │   └── tfliteSerializer.ts         # TFLite v3 FlatBuffer compiler, INT8 quantizer & H7 profiler
    ├── hardware/
    │   ├── openmvProtocol.ts           # OpenMV USBDBG binary protocol (921600 VCP), Raw REPL & flash deploy
    │   ├── stm32DfuFlasher.ts          # WebUSB ST DfuSe (AN3156) OpenMV v4.4.1 firmware flasher
    │   ├── peripheralRpc.ts            # Live STM32H743 GPIO / ADC / PWM / I2C / SD & binary deploy RPCs
    │   ├── st7735TwinRenderer.ts       # Real-time 0.96" ST7735 160×80 SPI4 onboard LCD digital twin renderer
    │   └── visionProcessor.ts          # Real-time RGB histogram & overlay canvas pipeline
    └── components/
        ├── StudioHeader.tsx            # Top menu bar, view switcher, Projects/Presets/AI toggles, Run & Deploy
        ├── PinoutPanel.tsx             # Interactive STM32H743 PCB digital twin, 0.96" ST7735 LCD & live I/O
        ├── NodeLibrary.tsx             # Searchable 56-block catalog sidebar (drag or click)
        ├── FlowCanvas.tsx              # Auto-fitting pan/zoom DAG editor & inline node controls
        ├── BlockPropertiesPanel.tsx    # Docked right-tab block inspector with typed dropdowns & pin sync
        ├── CodeEditorPanel.tsx         # Syntax-highlighted MicroPython editor, 1:1 line map & error guard
        ├── FirmwareFlashModal.tsx      # WebUSB DFU OpenMV v4.4.1 firmware flasher modal for WeAct H743
        ├── MlTrainingStudio.tsx        # Edge Impulse + Teachable Machine TFLite training & optimizer UI
        ├── PresetGalleryModal.tsx      # Searchable 21-preset gallery with 56/56 block coverage indicator
        ├── ProjectListModal.tsx        # Server-side SQLite project list, create, rename, duplicate & switch UI
        ├── AiAssistantPanel.tsx        # AI Pipeline & Hardware Assistant chat panel with action cards
        ├── ConsolePanel.tsx            # System Log, live Serial Monitor & graph/code problem diagnostics
        └── VideoStreamPanel.tsx        # Double-buffered USB video stream, snapshots & RGB histogram
```

---

## System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend IDE Workspace (React 19 + TypeScript)"]
        direction LR
        PIN["PinoutPanel\nSTM32H743 2×21 Digital Twin\n+ 0.96″ ST7735 LCD Twin"]
        LIB["NodeLibrary, Presets & Projects\n56 Blocks · 21 Presets · SQLite Projects"]
        CANVAS["FlowCanvas\nInteractive DAG Editor"]
        PROPS["BlockPropertiesPanel\nTyped Dropdowns & Pin Sync"]
        CODE["CodeEditorPanel\nSyntax Highlighting, 1:1 Line Map\n& Unmapped Code Guard"]
        ML["MlTrainingStudio\nTF.js Training & CMSIS-NN\nTFLite v3 Compiler"]
        AIUI["AiAssistantPanel\nChat + Action Cards"]
        VIDEO["VideoStreamPanel\nrAF Frame Presenter\n& RGB Histogram"]
        CONSOLE["ConsolePanel\nSerial Monitor & Problems"]
    end

    subgraph BACKEND["Full-Stack Backend (Express + node:sqlite + @google/genai)"]
        API["server.ts\n/api/projects/* · /api/ai/chat · /api/health"]
        DB[("server/projectsDb.ts\nSQLite (data/studio.db)")]
    end

    subgraph COMPILER["Compilation & Validation Engine"]
        DAG["micropythonCompiler.ts\nTopological Sort · Cycle/Pin Validation\n1:1 OpenMV v4.4.1 Codegen (main.py)"]
        VAL["codeToBlockValidator.ts\n& micropythonSyntax.ts\n1:1 Sync vs Custom-Code Error Guard"]
    end

    subgraph TRANSPORT["Browser Hardware Transport & Digital Twin Layer"]
        OMV["openmvProtocol.ts\nOpenMV USBDBG (0x30 · 921600 VCP)\n512KB Double-Buffered Framebuffer\nMicroPython Raw REPL & Flash Deploy"]
        RPC["peripheralRpc.ts\nGPIO · ADC · PWM · I2C · /sd & .tflite RPCs"]
        LCD["st7735TwinRenderer.ts\n0.96″ ST7735 160×80 SPI4 Twin"]
        UVC["MediaDevices UVC\nStandard USB Camera Stream"]
        VIS["visionProcessor.ts\nCanvas Overlay & Live RGB Histogram"]
    end

    subgraph HW["Target Hardware — WeAct Studio STM32H743VIT6"]
        MCU["ARM Cortex-M7 @ 480 MHz\n2MB Flash · 1MB SRAM\nOpenMV Firmware v4.4.1"]
        PERIPH["24-pin DCMI Camera (OV5640/OV2640/OV7670)\n0.96″ ST7735 SPI4 TFT · SDMMC1 MicroSD\nGPIO · ADC · DAC · TIM PWM · I2C · SPI · UART · FDCAN"]
    end

    LIB -->|"Add Node / Load Preset / Switch Project"| CANVAS
    LIB <-->|"REST CRUD (/api/projects/*)"| API
    API <-->|"SQLite Queries"| DB
    PROPS <-->|"Typed Params & Pin Sync"| CANVAS
    PIN <-->|"Bound Pins & Overrides"| CANVAS
    CANVAS -->|"Nodes + Edges + Pin Config"| DAG
    DAG -->|"Compiled main.py + Line Ranges"| CODE
    CODE <-->|"Tokenize & Validate Manual Edits"| VAL
    VAL -->|"Sync ke Block"| CANVAS
    DAG -->|"Graph Problems"| CONSOLE
    VAL -->|"Unmapped Code Errors"| CONSOLE

    AIUI <-->|"Live Context & Structured Actions"| API
    AIUI -->|"Build / Edit Flow & Pins"| CANVAS
    AIUI -->|"Flash / Serial / Peripheral Actions"| OMV
    ML -->|"Sync Model Node"| CANVAS
    ML -->|"Deploy /sd/*.tflite"| RPC

    CODE -->|"Run / Deploy main.py"| OMV
    PIN -->|"Read/Write Hardware RPC"| RPC
    RPC -->|"Raw REPL / Exec"| OMV
    OMV <-->|"Web Serial API (USB Type-C VCP)"| MCU
    MCU <--> PERIPH

    OMV -->|"Buffered JPEG / RGB565 Frames"| VIS
    UVC -->|"Video Frame Capture"| VIS
    VIS -->|"Rendered Canvas + Histogram"| VIDEO
    VIS -->|"Live Frame + draw_string Overlay"| LCD
    LCD -->|"160×80 Virtual LCD"| PIN
    VIS -->|"Live Stage Thumbnails"| CANVAS
    OMV -->|"TX/RX Stdout & REPL"| CONSOLE
```

### Architecture Layers

1. **Workspace UI Layer (`src/components/`)**: Multi-panel IDE layout combining the hardware pinout & 0.96" ST7735 LCD digital twin on the left, the searchable 56-block library + visual flow canvas (or Split/Code/`Train ML` views) + serial console in the center, modals for **Studio Projects (SQLite)**, **WebUSB DFU Firmware Flasher**, and the **21-Preset Gallery**, and dockable right panels for `Video Stream` | `Block Properties` and the **AI Pipeline Assistant**.
2. **Server-Side Persistence, Firmware Proxy & AI Backend (`server.ts`, `server/projectsDb.ts`, `src/api/projectsApi.ts`)**: Express server mounting Vite middleware in development and serving `dist/` in production while exposing:
   - **Project Persistence (`node:sqlite` → `data/studio.db`)**: `GET /api/projects`, `GET /api/projects/active`, `GET /api/projects/:id`, `POST /api/projects`, `PUT /api/projects/:id`, `POST /api/projects/:id/activate`, `POST /api/projects/:id/duplicate`, `DELETE /api/projects/:id`, and `GET /api/health`.
   - **WeAct STM32H743 Firmware Fetch & Cache**: `GET /api/firmware/weact-h743`, `POST /api/firmware/weact-h743/prepare`, `GET /api/firmware/weact-h743/download` to proxy and SHA-256/CRC32 verify the official OpenMV v4.4.1 `openmv.bin`.
   - **AI Pipeline Assistant (`@google/genai`)**: `POST /api/ai/chat` and `GET /api/ai/health` with structured action schemas and server-only `GEMINI_API_KEY` handling.
3. **Knowledge Graph, Typed Schemas & Presets (`src/ai/studioKnowledge.ts`, `src/data/blockParamSchemas.ts`, `src/data/projectPresets.ts`)**: Encodes all 56 OpenMV v4.4.1 blocks, port compatibility rules, typed parameter dropdown/pin schemas, and WeAct STM32H743VIT6 hardware specs, paired with a deterministic topological column auto-layout engine (`materializeAiFlowGraph`).
4. **1:1 Compilation, Syntax Highlighting & Custom-Code Guard (`src/compiler/`, `src/utils/micropythonSyntax.ts`)**:
   - `micropythonCompiler.ts` converts the DAG and active pinout bindings into syntax-clean OpenMV v4.4.1 MicroPython using Kahn's topological sort, emitting deterministic variable bindings, per-node line ranges, and pin/graph conflict diagnostics.
   - `micropythonSyntax.ts` tokenizes MicroPython/OpenMV code with verbatim character fidelity so `<pre>` syntax overlays remain pixel-aligned with the `<textarea>` editor.
   - `codeToBlockValidator.ts` diffs manual code edits against compiled output to distinguish 1:1 mappable block parameter changes (syncable via **Sync ke Block**) from unsupported custom code without a block representation.
5. **Hardware Transport, Digital Twin & Vision Layer (`src/hardware/`)**:
   - `openmvProtocol.ts` drives the official OpenMV `usbdbg.h` binary protocol over Web Serial (`921600` baud with `12000000` fallback, `DTR=true / RTS=false`, 2-phase 6-byte USBDBG framing, double-buffered 512 KB framebuffer polling, and MicroPython Raw REPL flash writes) with automatic `OV7670 (0x76)` single-framebuffer safeguards.
   - `peripheralRpc.ts` executes atomic MicroPython snippets on the connected STM32H743 to read/write GPIO states, sample ADC channels, update hardware timer PWM frequency/duty, scan I2C buses, list `/sd` files, and flash chunked `.tflite` + `labels.txt` binaries.
   - `st7735TwinRenderer.ts` renders the live 0.96" ST7735 160×80 SPI4 onboard LCD directly onto the PCB digital twin and expandable preview modal.
   - `visionProcessor.ts` computes real pixel histograms and renders HUD overlays (tracking reticles, grid, FPS) onto the `<canvas>` presenter.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **UI Framework** | React 19, TypeScript | Component architecture, strict typing, hooks-based state |
| **Build Tooling** | Vite 8, `@vitejs/plugin-react` | Fast dev server and optimized production bundling |
| **Styling & Icons** | Tailwind CSS v4, Lucide React | Utility styling, dot-grid canvas, crisp IDE iconography |
| **Project Database** | Node.js `node:sqlite` + Express | Server-side SQLite persistence (`data/studio.db`) via `/api/projects/*` REST API |
| **Code Editor & Compiler** | Custom MicroPython Tokenizer + Kahn DAG Compiler + 1:1 Validator | Pixel-aligned syntax highlighting, 1:1 OpenMV v4.4.1 codegen, Sync-to-Block & unmapped code blocking |
| **Edge ML Engine** | TensorFlow.js (`@tensorflow/tfjs`) + Custom TFLite v3 FlatBuffer Compiler | Real in-browser Classification / FOMO / Segmentation / Pose training, INT8 CMSIS-NN quantization, pruning & `.tflite` binary serialization |
| **AI Pipeline Assistant** | Express + `@google/genai` (server-side) | Knowledge-graph-grounded OpenMV pipeline synthesis, pin conflict auditing, serial diagnostics & flash actions |
| **Hardware I/O** | Web Serial API (`navigator.serial`) | Direct USB VCP OpenMV `usbdbg` protocol, MicroPython Raw REPL & chunked binary flash deploy |
| **Video & LCD Twin** | MediaDevices API (`getUserMedia`) & HTML5 Canvas 2D | USB UVC capture, double-buffered JPEG/RGB565 decode, 0.96" ST7735 160×80 LCD twin, PNG/WebM recording |
| **Target Firmware** | OpenMV v4.4.1 (MicroPython) | `sensor`, `image`, `tf`, `mjpeg`, `display`, `lcd`, `pyb`, `machine`, `os` |
| **Target Board** | WeAct Studio STM32H743VIT6 | ARM Cortex-M7 @ 480 MHz, 2 MB Flash, 1 MB SRAM, 0.96" ST7735 SPI4 TFT, 2×21 headers |

---

## How to Build

### Prerequisites

- **Node.js** `>= 22.5` (required for built-in `node:sqlite` server persistence) and **npm** `>= 10.x`
- **Chromium-based browser** (Google Chrome or Microsoft Edge) for **Web Serial API** USB hardware access (`localhost` or HTTPS required)
- **`GEMINI_API_KEY`** environment variable configured on the server (see `.env.example`) to enable the **AI Pipeline Assistant**

### Local Development

```bash
# 1. Install dependencies
npm install

# 2. Configure server environment variables (copy .env.example -> .env and set GEMINI_API_KEY)
cp .env.example .env

# 3. Start the full-stack Express + Vite + SQLite server on http://localhost:3000
npm run dev
```

### Type-Checking & Production Bundle

```bash
# Run strict TypeScript validation (zero emit)
npm run lint

# Build the production frontend bundle into ./dist
npm run build

# Run the production Express server (serves ./dist + /api/projects/* + /api/ai/*)
NODE_ENV=production npx tsx server.ts
```

---

## How to Deploy

### 1. Deploy the Full-Stack Application

Embedded Vision Studio runs as an Express + Vite full-stack Node.js service (`server.ts`) serving the compiled SPA (`dist/`), server-side SQLite project persistence (`/api/projects/*` backed by `data/studio.db`), and the server-side AI Assistant routes (`/api/ai/chat`, `/api/ai/health`). Because the Web Serial API requires a **secure context (HTTPS)** outside `localhost`, deploy behind TLS on any Node.js 22+ container host:

- **Container / Cloud Run / Fly.io / Render**:
  - Build command: `npm install && npm run build`
  - Start command: `NODE_ENV=production npx tsx server.ts` (or `npm start` on Node 22+ with TypeScript stripping)
  - Persistent storage: mount a writable volume at `./data` to retain `data/studio.db` across restarts
  - Required environment variable: `GEMINI_API_KEY` (kept strictly server-side)
  - Default port: `3000` (configurable via `PORT`)

### 2. Deploy Compiled `main.py` to WeAct STM32H743VIT6 Hardware

1. Flash **OpenMV Firmware v4.4.1** for **WeAct STM32H743** onto your board and connect it via USB Type-C.
2. Open **Embedded Vision Studio** in Chrome or Edge.
3. Click **Connect → OpenMV USB VCP (Web Serial)** (or **MicroPython REPL Serial**) and select the STM32 Virtual COM Port (`0x1209:0xABD1`).
4. Build or customize your vision pipeline on the flow canvas (double-click any block to adjust typed settings in **Block Properties**) and inspect the syntax-highlighted `main.py` in **Split** or **Code** view.
5. Once connected (enabling the **Run** and **Deploy** toolbar actions), click **Run** to stream live execution + USB framebuffer video + live 0.96" ST7735 LCD twin output, or click **Deploy** (or **Board → Deploy main.py & Reboot Standalone**) to write the compiled `main.py` directly into the STM32H743 onboard flash filesystem so it runs autonomously on power-up.

---

<div align="center">
  <sub>Built for WeAct Studio STM32H743VIT6 · OpenMV Firmware v4.4.1</sub>
</div>
