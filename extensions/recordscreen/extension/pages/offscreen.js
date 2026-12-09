// Offscreen document (Chrome): runs the recorder so recording continues after the popup
// closes. Only chrome.runtime is available here; settings arrive with the 'prepare' message.
import { hostRecorder } from '../lib/recorder-host.js';
hostRecorder();
