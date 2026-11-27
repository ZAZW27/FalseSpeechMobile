/**
 * @format
 */


import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { registerWidgetTaskHandler } from 'react-native-android-widget';
import { WidgetTaskHandler } from './src/widgets/WidgetTaskHandler';

registerWidgetTaskHandler(WidgetTaskHandler);

AppRegistry.registerComponent(appName, () => App);
