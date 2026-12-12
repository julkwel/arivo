import type { AlertButton } from 'react-native';

/**
 * Alert.alert for the browser (react-native-web's Alert does nothing): a message, or a
 * confirm dialog when there is a cancel button and an action.
 */
export function alert(title: string, message?: string, buttons?: AlertButton[]): void {
  const text = message ? `${title}\n\n${message}` : title;
  const action = buttons?.find((b) => b.style !== 'cancel');
  const cancel = buttons?.find((b) => b.style === 'cancel');
  if (buttons && buttons.length > 1 && action) {
    if (window.confirm(text)) action.onPress?.();
    else cancel?.onPress?.();
    return;
  }
  window.alert(text);
  action?.onPress?.();
}
