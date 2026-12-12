import { Alert } from 'react-native';

/** Alert.alert on Android and iOS; alert.web.ts replaces it in the browser, where Alert does nothing. */
export const alert = Alert.alert;
