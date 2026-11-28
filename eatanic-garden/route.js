// Only resume a pending checkout on a known transaction screen. New URL shapes need review.
var ReservationRoutes = (() => {
  function checkout(url) {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://app.catchtable.co.kr') return false;
    // Do not accept account history or an existing booking's detail/cancellation screen.
    return /^\/ct\/(?:review|checkout|payment|(?:booking|reservation)(?:\/(?:review|checkout|payment|confirm|complete))?)\/?$/.test(parsed.pathname);
  }
  return { checkout };
})();
