import "./lib/badges";
import "./lib/overlayBridge";
import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import "./polish.css";
import "./motion.css";
import "./styles/idle.css"; // пауза анимаций, когда окно не в фокусе
import "./lib/idle";

createApp(App).mount('#app')
