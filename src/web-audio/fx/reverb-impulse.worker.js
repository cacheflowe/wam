/** Worker side of synthesizeImpulseAsync() (reverb-impulse-client.js). */
import { synthesizeImpulse } from "./reverb-impulse.js";

self.onmessage = ({ data: { id, options } }) => {
  const channels = synthesizeImpulse(options);
  self.postMessage({ id, channels }, channels.map((c) => c.buffer));
};
