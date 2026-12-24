import { useState } from "react";

/** The state of one `Toast`, showing one message at a time. */
export function useToast() {
  // `id` is new for each message, so that each gets the full time.
  const [toast, setToast] = useState({ id: 0, open: false, message: "" });
  const show = (message: string) => setToast(({ id }) => ({ id: id + 1, open: true, message }));
  const hide = () => setToast((last) => ({ ...last, open: false }));
  return {
    show,
    hide,
    props: {
      open: toast.open,
      toastId: toast.id,
      message: toast.message,
      // A toast closes itself after its Undo, by when the next message may have taken its place.
      onOpenChange: (open: boolean) =>
        setToast((last) => (last.id === toast.id ? { ...last, open } : last)),
    },
  };
}
