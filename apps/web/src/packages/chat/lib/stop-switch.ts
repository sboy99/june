/** Stop, from the button to the run. A press before anything listens is kept for it. */
export function createStopSwitch() {
  let pressed = false;
  let listeners: readonly (() => void)[] = [];
  return {
    /** True once Stop has been pressed. */
    isPressed: () => pressed,
    press() {
      pressed = true;
      for (const listen of listeners) listen();
    },
    onPress(listen: () => void) {
      listeners = [...listeners, listen];
      if (pressed) listen();
    },
  };
}

export type StopSwitch = ReturnType<typeof createStopSwitch>;
