/** Stop, from the button to the run. A press before anything listens is kept for it. */
export function createStopSwitch() {
  let pressed = false;
  let listener: (() => void) | undefined;
  return {
    /** True once Stop has been pressed. */
    isPressed: () => pressed,
    press() {
      pressed = true;
      listener?.();
    },
    onPress(listen: () => void) {
      listener = listen;
      if (pressed) listen();
    },
  };
}

export type StopSwitch = ReturnType<typeof createStopSwitch>;
