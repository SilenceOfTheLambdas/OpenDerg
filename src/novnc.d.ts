declare module "@novnc/novnc" {
  export default class RFB extends EventTarget {
    constructor(node: HTMLElement, url: string);
    viewOnly: boolean;
    scaleViewport: boolean;
    disconnect(): void;
  }
}
