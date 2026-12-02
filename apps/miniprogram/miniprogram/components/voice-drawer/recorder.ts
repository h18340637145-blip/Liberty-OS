type Recording = WechatMiniprogram.OnStopListenerResult;

interface RecordingSession {
  owner: object;
  state: 'authorizing' | 'starting' | 'recording' | 'stopping';
  released: boolean;
  cancelled: boolean;
  onStop: (result?: Recording, justAuthorized?: boolean) => void;
  onError: (message: string, permissionDenied?: boolean) => void;
}

// 单次语音快记限制为 30 秒。
export const MAX_RECORD_DURATION_MS = 30_000;

let recorder: WechatMiniprogram.RecorderManager | undefined;
let session: RecordingSession | undefined;
let recordScopeGranted = false;

export function removeRecording(path: string) {
  if (path) {
    wx.getFileSystemManager().unlink({ filePath: path, fail: () => undefined });
  }
}

/**
 * 打开语音抽屉时前置预检/申请麦克风权限，避免首次长按被授权弹窗中断
 */
export function prepareRecordPermission(onDenied?: () => void) {
  if (recordScopeGranted) return;
  wx.getSetting({
    success: ({ authSetting }) => {
      if (authSetting['scope.record'] === true) {
        recordScopeGranted = true;
        return;
      }
      if (authSetting['scope.record'] === false) {
        onDenied?.();
        return;
      }
      wx.authorize({
        scope: 'scope.record',
        success: () => {
          recordScopeGranted = true;
        },
        fail: () => {
          onDenied?.();
        },
      });
    },
  });
}

function failRecording(message: string, permissionDenied = false) {
  const active = session;
  session = undefined;
  if (active && !active.cancelled) active.onError(message, permissionDenied);
}

function stopRecorder(active: RecordingSession) {
  if (active.state !== 'recording') return;
  active.state = 'stopping';
  try {
    recorder?.stop();
  } catch {
    failRecording('结束录音失败，请重试或直接输入文字。');
  }
}

function getRecorder() {
  if (recorder) return recorder;

  const manager = wx.getRecorderManager();
  manager.onStart(() => {
    if (!session) return;
    session.state = 'recording';
    if (session.released) stopRecorder(session);
  });
  manager.onStop((result) => {
    const active = session;
    session = undefined;
    if (active && !active.cancelled) active.onStop(result, false);
    else removeRecording(result.tempFilePath);
  });
  manager.onError(() => failRecording('录音失败，请检查麦克风权限后重试，或直接输入文字。'));
  manager.onInterruptionBegin?.(() => {
    if (!session || session.cancelled) return;
    session.onError('录音被系统来电或通知中断，请重试或直接输入文字。');
    releaseRecording(session.owner, true);
  });

  recorder = manager;
  return manager;
}

function beginHardwareRecord(active: RecordingSession) {
  if (session !== active) return;
  if (active.released) {
    session = undefined;
    active.onStop(undefined, true);
    return;
  }
  active.state = 'starting';
  try {
    getRecorder().start({
      format: 'mp3',
      duration: MAX_RECORD_DURATION_MS,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
    });
  } catch {
    failRecording('无法启动麦克风录音，请重试或直接输入文字。');
  }
}

export function markRecordPermissionGranted() {
  recordScopeGranted = true;
}

export function startVoiceRecording(
  owner: object,
  onStop: RecordingSession['onStop'],
  onError: RecordingSession['onError']
) {
  if (session) {
    onError('上一段录音正在结束，请稍后重试。');
    return;
  }

  const active: RecordingSession = {
    owner,
    state: recordScopeGranted ? 'starting' : 'authorizing',
    released: false,
    cancelled: false,
    onStop,
    onError,
  };
  session = active;

  if (recordScopeGranted) {
    beginHardwareRecord(active);
    return;
  }

  wx.getSetting({
    success: ({ authSetting }) => {
      if (session !== active) return;
      if (authSetting['scope.record']) {
        recordScopeGranted = true;
        beginHardwareRecord(active);
        return;
      }
      wx.authorize({
        scope: 'scope.record',
        success: () => {
          recordScopeGranted = true;
          if (session !== active) return;
          session = undefined;
          active.onStop(undefined, true);
        },
        fail: () => {
          if (session === active) {
            failRecording('请在设置中允许使用麦克风，或直接在下方输入文字。', true);
          }
        },
      });
    },
    fail: () => {
      if (session === active) {
        failRecording('读取麦克风权限失败，请直接在下方输入文字。');
      }
    },
  });
}

export function releaseRecording(owner: object, cancel = false) {
  const active = session;
  if (!active || active.owner !== owner) return;
  active.released = true;
  active.cancelled ||= cancel;
  if (active.state === 'authorizing') {
    if (cancel) session = undefined;
    return;
  }
  stopRecorder(active);
}
