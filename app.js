// DOM Elements
const videoEl = document.getElementById('shared-screen-video');
const displayCanvas = document.getElementById('display-canvas');
const annotationCanvas = document.getElementById('annotation-canvas');
const welcomeOverlay = document.getElementById('welcome-overlay');
const initCaptureBtn = document.getElementById('init-capture-btn');

// Control Buttons
const startRecBtn = document.getElementById('start-rec-btn');
const pauseRecBtn = document.getElementById('pause-rec-btn');
const stopRecBtn = document.getElementById('stop-rec-btn');
const micToggle = document.getElementById('mic-toggle');
const clearBtn = document.getElementById('clear-btn');
const eraserBtn = document.getElementById('eraser-btn');
const brushSizeInput = document.getElementById('brush-size');
const brushSizeVal = document.getElementById('brush-size-val');

// Status & Timer
const statusDot = document.getElementById('recording-status-dot');
const statusText = document.getElementById('recording-status-text');
const timerContainer = document.getElementById('timer-container');
const timerDot = document.getElementById('timer-dot');
const timerDisplay = document.getElementById('timer-display');

// Export Modal
const exportPanel = document.getElementById('export-panel');
const playbackVideo = document.getElementById('playback-video');
const closeExportBtn = document.getElementById('close-export-btn');
const discardBtn = document.getElementById('discard-btn');
const downloadBtn = document.getElementById('download-btn');

// Canvas Contexts
const displayCtx = displayCanvas.getContext('2d');
const annotationCtx = annotationCanvas.getContext('2d');

// State Variables
let displayStream = null;
let micStream = null;
let audioCtx = null;
let audioDestination = null;
let mediaRecorder = null;
let recordedChunks = [];
let animationFrameId = null;

// Drawing State
let isDrawing = false;
let lastX = 0;
let lastY = 0;
let brushColor = '#FFC000'; // Default Gold
let brushSize = 5;
let isEraserMode = false;
let canvasRect = null;
let scaleX = 1;
let scaleY = 1;

// Recording Timer State
let timerInterval = null;
let startTime = 0;
let elapsedTime = 0;
let isPaused = false;
let pauseStartTime = 0;

/* ==========================================================================
   1. INITIAL SCREEN CAPTURE SETUP
   ========================================================================== */

initCaptureBtn.addEventListener('click', initScreenCapture);

async function initScreenCapture() {
  try {
    // Request Display Media (Screen Sharing)
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: 'always',
        displaySurface: 'monitor' // recommend monitor
      },
      audio: true // Request system audio
    });

    // Set video element source
    videoEl.srcObject = displayStream;
    
    // Setup Canvas sizes based on video stream settings
    const videoTrack = displayStream.getVideoTracks()[0];
    const settings = videoTrack.getSettings();
    const width = settings.width || 1280;
    const height = settings.height || 720;
    
    setupCanvasDimensions(width, height);

    // Play video
    await videoEl.play();

    // Start drawing loop to render screen + annotations
    startRenderLoop();

    // Setup track end listener (user stops sharing via browser bar)
    videoTrack.onended = () => {
      stopScreenCapture();
    };

    // Update UI status
    welcomeOverlay.classList.add('hidden');
    startRecBtn.disabled = false;
    
    statusDot.className = 'status-dot ready';
    statusText.textContent = 'READY';

  } catch (error) {
    console.error('Error during screen capture initialization:', error);
    alert('画面共有の開始に失敗しました。権限やブラウザの設定を確認してください。');
  }
}

function setupCanvasDimensions(width, height) {
  displayCanvas.width = width;
  displayCanvas.height = height;
  annotationCanvas.width = width;
  annotationCanvas.height = height;
  
  // Set default canvas brush settings
  resetCanvasBrushSettings();
}

function resetCanvasBrushSettings() {
  annotationCtx.lineCap = 'round';
  annotationCtx.lineJoin = 'round';
  annotationCtx.strokeStyle = brushColor;
  annotationCtx.lineWidth = brushSize;
  annotationCtx.globalCompositeOperation = 'source-over';
}

function stopScreenCapture() {
  // If recording, stop it first
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    stopRecording();
  }

  // Stop drawing animation loop
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  // Stop display stream tracks
  if (displayStream) {
    displayStream.getTracks().forEach(track => track.stop());
    displayStream = null;
  }

  // Stop mic stream tracks
  if (micStream) {
    micStream.getTracks().forEach(track => track.stop());
    micStream = null;
  }

  videoEl.srcObject = null;
  
  // Clear canvases
  displayCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
  annotationCtx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);

  // Reset UI
  welcomeOverlay.classList.remove('hidden');
  startRecBtn.disabled = true;
  pauseRecBtn.disabled = true;
  stopRecBtn.disabled = true;
  pauseRecBtn.textContent = '一時停止';
  
  statusDot.className = 'status-dot';
  statusText.textContent = 'DISCONNECTED';
  
  resetTimer();
}

/* ==========================================================================
   2. ANNOTATION SYSTEM (Pencil & Eraser on Canvas)
   ========================================================================== */

// Event Listeners for drawing
annotationCanvas.addEventListener('mousedown', startDrawing);
annotationCanvas.addEventListener('mousemove', draw);
annotationCanvas.addEventListener('mouseup', stopDrawing);
annotationCanvas.addEventListener('mouseleave', stopDrawing);

annotationCanvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  startDrawing(e);
}, { passive: false });
annotationCanvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  draw(e);
}, { passive: false });
annotationCanvas.addEventListener('touchend', stopDrawing);

// Color picking logic
document.querySelectorAll('.color-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    // Disable eraser mode when color is selected
    isEraserMode = false;
    eraserBtn.classList.remove('active');
    annotationCtx.globalCompositeOperation = 'source-over';

    // Remove active class from other buttons
    document.querySelectorAll('.color-btn').forEach(b => b.classList.remove('active'));
    
    // Add active class to clicked button
    e.target.classList.add('active');
    
    // Set active brush color
    brushColor = e.target.getAttribute('data-color');
    annotationCtx.strokeStyle = brushColor;
  });
});

// Size slider logic
brushSizeInput.addEventListener('input', (e) => {
  brushSize = parseInt(e.target.value);
  brushSizeVal.textContent = `${brushSize}px`;
  annotationCtx.lineWidth = brushSize;
});

// Eraser button logic
eraserBtn.addEventListener('click', () => {
  isEraserMode = !isEraserMode;
  
  if (isEraserMode) {
    eraserBtn.classList.add('active');
    // Set destination-out to erase
    annotationCtx.globalCompositeOperation = 'destination-out';
    // Deselect colors visually
    document.querySelectorAll('.color-btn').forEach(b => b.classList.remove('active'));
  } else {
    eraserBtn.classList.remove('active');
    annotationCtx.globalCompositeOperation = 'source-over';
    
    // Restore default gold color selection
    const defaultColorBtn = document.querySelector('.color-gold');
    defaultColorBtn.classList.add('active');
    brushColor = defaultColorBtn.getAttribute('data-color');
    annotationCtx.strokeStyle = brushColor;
  }
});

// Clear annotations
clearBtn.addEventListener('click', () => {
  annotationCtx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
});

// Drawing logic implementation
function startDrawing(e) {
  if (!displayStream) return;
  isDrawing = true;
  
  // Refresh coordinates scale factor
  canvasRect = annotationCanvas.getBoundingClientRect();
  scaleX = annotationCanvas.width / canvasRect.width;
  scaleY = annotationCanvas.height / canvasRect.height;
  
  const coords = getCanvasCoords(e);
  lastX = coords.x;
  lastY = coords.y;
}

function draw(e) {
  if (!isDrawing) return;
  
  const coords = getCanvasCoords(e);
  
  annotationCtx.beginPath();
  annotationCtx.moveTo(lastX, lastY);
  annotationCtx.lineTo(coords.x, coords.y);
  annotationCtx.stroke();
  
  lastX = coords.x;
  lastY = coords.y;
}

function stopDrawing() {
  isDrawing = false;
}

function getCanvasCoords(e) {
  let clientX, clientY;
  
  if (e.touches && e.touches.length > 0) {
    clientX = e.touches[0].clientX;
    clientY = e.touches[0].clientY;
  } else {
    clientX = e.clientX;
    clientY = e.clientY;
  }
  
  return {
    x: (clientX - canvasRect.left) * scaleX,
    y: (clientY - canvasRect.top) * scaleY
  };
}

/* ==========================================================================
   3. ANIMATION RENDER LOOP (Merge video frame + annotations)
   ========================================================================== */

function startRenderLoop() {
  function render() {
    if (videoEl.readyState >= 2) { // HAVE_CURRENT_DATA or higher
      // Clear main canvas
      displayCtx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
      
      // Draw sharing screen video frame
      displayCtx.drawImage(videoEl, 0, 0, displayCanvas.width, displayCanvas.height);
      
      // Draw annotations on top
      displayCtx.drawImage(annotationCanvas, 0, 0, displayCanvas.width, displayCanvas.height);
    }
    animationFrameId = requestAnimationFrame(render);
  }
  
  animationFrameId = requestAnimationFrame(render);
}

/* ==========================================================================
   4. RECORDING SYSTEM (Audio Mixing & MediaRecorder WebM)
   ========================================================================== */

startRecBtn.addEventListener('click', startRecording);
pauseRecBtn.addEventListener('click', togglePauseRecording);
stopRecBtn.addEventListener('click', stopRecording);

async function startRecording() {
  if (!displayStream) return;
  
  recordedChunks = [];
  
  // 1. Setup Audio mixing (System Audio + Microphone)
  let mixedAudioTrack = null;
  const useMic = micToggle.checked;
  
  try {
    mixedAudioTrack = await mixAudio(displayStream, useMic);
  } catch (error) {
    console.error('Audio mixing failed:', error);
  }
  
  // 2. Capture combined video stream from displayCanvas
  const canvasVideoStream = displayCanvas.captureStream(30); // 30 FPS
  const videoTrack = canvasVideoStream.getVideoTracks()[0];
  
  // 3. Assemble recording stream
  const recordingStream = new MediaStream();
  recordingStream.addTrack(videoTrack);
  if (mixedAudioTrack) {
    recordingStream.addTrack(mixedAudioTrack);
  }
  
  // 4. Initialize MediaRecorder
  let options = { mimeType: 'video/webm;codecs=vp9,opus' };
  if (!MediaRecorder.isTypeSupported(options.mimeType)) {
    options = { mimeType: 'video/webm;codecs=vp8,opus' };
  }
  if (!MediaRecorder.isTypeSupported(options.mimeType)) {
    options = { mimeType: 'video/webm' };
  }
  
  try {
    mediaRecorder = new MediaRecorder(recordingStream, options);
    
    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };
    
    mediaRecorder.onstop = () => {
      handleRecordingStop();
    };
    
    // Start Recording
    mediaRecorder.start(1000); // chunk data every 1 second
    
    // Start Timer
    startTimer();
    
    // Update UI Status
    startRecBtn.disabled = true;
    pauseRecBtn.disabled = false;
    stopRecBtn.disabled = false;
    micToggle.disabled = true;
    
    statusDot.className = 'status-dot recording';
    statusText.textContent = 'RECORDING';
    
    document.getElementById('canvas-wrapper').classList.add('recording-active');
    
  } catch (error) {
    console.error('Failed to start MediaRecorder:', error);
    alert('録画の開始に失敗しました。対応外のビデオフォーマットの可能性があります。');
  }
}

async function mixAudio(displayStream, useMic) {
  const displayAudioTracks = displayStream.getAudioTracks();
  const hasDisplayAudio = displayAudioTracks.length > 0;
  
  // If mic is checked, request user media audio
  if (useMic) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      console.warn('Microphone access denied:', e);
      alert('マイク音声の取得が拒否されました。システム音のみ、または音声なしで録音します。');
    }
  }
  
  const hasMicAudio = micStream && micStream.getAudioTracks().length > 0;
  
  // Case A: Both sources exist -> Mix them using AudioContext
  if (hasDisplayAudio && hasMicAudio) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    audioDestination = audioCtx.createMediaStreamDestination();
    
    // Create sources
    const displayAudioSource = audioCtx.createMediaStreamSource(new MediaStream([displayAudioTracks[0]]));
    const micAudioSource = audioCtx.createMediaStreamSource(micStream);
    
    // Connect sources to destination
    displayAudioSource.connect(audioDestination);
    micAudioSource.connect(audioDestination);
    
    return audioDestination.stream.getAudioTracks()[0];
  }
  
  // Case B: Only system sound exists
  if (hasDisplayAudio) {
    return displayAudioTracks[0];
  }
  
  // Case C: Only mic sound exists
  if (hasMicAudio) {
    return micStream.getAudioTracks()[0];
  }
  
  // Case D: No audio sources
  return null;
}

function togglePauseRecording() {
  if (!mediaRecorder) return;
  
  if (mediaRecorder.state === 'recording') {
    mediaRecorder.pause();
    isPaused = true;
    pauseStartTime = Date.now();
    
    pauseRecBtn.textContent = '再開';
    statusDot.className = 'status-dot paused';
    statusText.textContent = 'PAUSED';
    timerDot.classList.remove('blink');
  } else if (mediaRecorder.state === 'paused') {
    // Calculate paused duration to offset timer
    elapsedTime += (Date.now() - pauseStartTime);
    
    mediaRecorder.resume();
    isPaused = false;
    
    pauseRecBtn.textContent = '一時停止';
    statusDot.className = 'status-dot recording';
    statusText.textContent = 'RECORDING';
    timerDot.classList.add('blink');
  }
}

function stopRecording() {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') return;
  
  mediaRecorder.stop();
  
  // Stop mic capture tracks if any
  if (micStream) {
    micStream.getTracks().forEach(track => track.stop());
    micStream = null;
  }
  
  // Stop audio mix context if any
  if (audioCtx) {
    audioCtx.close();
    audioCtx = null;
  }
  
  // Stop timer
  stopTimer();
  
  // Reset UI Controls
  startRecBtn.disabled = false;
  pauseRecBtn.disabled = true;
  stopRecBtn.disabled = true;
  micToggle.disabled = false;
  pauseRecBtn.textContent = '一時停止';
  
  statusDot.className = 'status-dot ready';
  statusText.textContent = 'READY';
  
  document.getElementById('canvas-wrapper').classList.remove('recording-active');
}

function handleRecordingStop() {
  // Create Blob from chunks
  const videoBlob = new Blob(recordedChunks, { type: 'video/webm' });
  const videoURL = URL.createObjectURL(videoBlob);
  
  // Setup playback video
  playbackVideo.src = videoURL;
  
  // Open export panel overlay
  exportPanel.classList.add('show');
  
  // Setup download click handler
  downloadBtn.onclick = () => {
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = videoURL;
    a.download = `onyx-recording-${Date.now()}.webm`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
    }, 100);
  };
}

/* ==========================================================================
   5. TIMER CONTROLS
   ========================================================================== */

function startTimer() {
  resetTimer();
  startTime = Date.now();
  timerDot.classList.add('blink');
  
  timerInterval = setInterval(() => {
    if (!isPaused) {
      const totalElapsed = Date.now() - startTime - elapsedTime;
      timerDisplay.textContent = formatTime(totalElapsed);
    }
  }, 200);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  timerDot.classList.remove('blink');
}

function resetTimer() {
  stopTimer();
  startTime = 0;
  elapsedTime = 0;
  isPaused = false;
  timerDisplay.textContent = '00:00:00';
}

function formatTime(ms) {
  let seconds = Math.floor(ms / 1000);
  let minutes = Math.floor(seconds / 60);
  let hours = Math.floor(minutes / 60);
  
  seconds = seconds % 60;
  minutes = minutes % 60;
  
  const pad = (num) => String(num).padStart(2, '0');
  
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/* ==========================================================================
   6. EXPORT / PLAYBACK CONTROLS
   ========================================================================== */

closeExportBtn.addEventListener('click', closeExportModal);
discardBtn.addEventListener('click', closeExportModal);

function closeExportModal() {
  exportPanel.classList.remove('show');
  
  // Clean video source and URL
  if (playbackVideo.src) {
    URL.revokeObjectURL(playbackVideo.src);
    playbackVideo.removeAttribute('src');
    playbackVideo.load();
  }
}
