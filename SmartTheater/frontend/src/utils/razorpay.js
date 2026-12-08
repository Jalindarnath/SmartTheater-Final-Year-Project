/**
 * Dynamic loader for Razorpay Checkout script (used only when payment_mode === 'razorpay').
 */
let loadPromise = null;

export function loadRazorpayCheckout() {
  if (typeof window !== 'undefined' && window.Razorpay) {
    return Promise.resolve(window.Razorpay);
  }
  if (loadPromise) return loadPromise;

  loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) {
        resolve(window.Razorpay);
      } else {
        loadPromise = null;
        reject(new Error('Razorpay SDK loaded without window.Razorpay.'));
      }
    };
    script.onerror = () => {
      loadPromise = null;
      reject(new Error('Failed to load Razorpay Checkout script.'));
    };
    document.body.appendChild(script);
  });

  return loadPromise;
}

