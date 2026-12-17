const MESSAGE_TYPE = "VITE_AUTO_HEIGHT";

const MIN_HEIGHT = 100;
const MAX_HEIGHT = 30000;

/* =========================================
   MEASURE ACTUAL PAGE CONTENT
========================================= */

function getContentHeight(content) {
  if (!content) {
    return 0;
  }

  const rect = content.getBoundingClientRect();

  /*
    Measure the actual content container.

    Avoid body.scrollHeight and
    documentElement.scrollHeight because
    those can include the existing iframe
    viewport height and prevent shrinking.
  */

  return Math.ceil(
    Math.max(
      content.scrollHeight,
      content.offsetHeight,
      rect.height,
      rect.bottom + window.scrollY
    )
  );
}

/* =========================================
   INITIALIZE WIX AUTO-HEIGHT
========================================= */

export function initWixAutoHeight(
  selector = "#root"
) {
  /*
    Only activate when the page is
    embedded inside an iframe.

    Standalone GitHub Pages behavior
    remains unchanged.
  */

  if (
    typeof window === "undefined" ||
    window.parent === window
  ) {
    return;
  }

  /*
    Tournament landing page: #root
    Tournament waiver page: main
  */

  const content = document.querySelector(selector);

  if (!content) {
    console.warn(
      "[Wix Auto Height] Content container not found:",
      selector
    );

    return;
  }

  let lastHeight = 0;
  let lastViewportWidth =
    document.documentElement.clientWidth;

  let animationFrame = null;
  let forceNextMeasurement = false;
  let disposed = false;

  const timeoutIds = new Set();

  /* =========================================
     SEND HEIGHT TO WIX
  ========================================= */

  const sendHeight = (force = false) => {
    if (disposed) {
      return;
    }

    if (force === true) {
      forceNextMeasurement = true;
    }

    /*
      Combine multiple layout changes
      into a single measurement per
      animation frame.
    */

    if (animationFrame !== null) {
      return;
    }

    animationFrame = window.requestAnimationFrame(() => {
      animationFrame = null;

      const shouldForce = forceNextMeasurement;

      forceNextMeasurement = false;

      const height = getContentHeight(content);

      /*
        Ignore incomplete or invalid
        initial measurements.
      */

      if (
        !Number.isFinite(height) ||
        height < MIN_HEIGHT
      ) {
        return;
      }

      /*
        Respect the existing height limit
        in our shared Wix custom element.
      */

      if (height > MAX_HEIGHT) {
        console.warn(
          "[Wix Auto Height] Content exceeds supported height:",
          height
        );

        return;
      }

      /*
        Avoid unnecessarily sending
        duplicate height measurements.
      */

      if (
        !shouldForce &&
        height === lastHeight
      ) {
        return;
      }

      lastHeight = height;

      /*
        Only transmit layout information.

        No waiver information, signatures,
        personal information, or form
        submission data is transmitted.
      */

      window.parent.postMessage(
        {
          type: MESSAGE_TYPE,
          height,
          pathname: window.location.pathname,
        },
        "*"
      );
    });
  };

  /* =========================================
     ADDITIONAL MEASUREMENTS
  ========================================= */

  const clearMeasurements = () => {
    timeoutIds.forEach((id) => {
      window.clearTimeout(id);
    });

    timeoutIds.clear();
  };

  const scheduleMeasurements = () => {
    if (disposed) {
      return;
    }

    clearMeasurements();

    sendHeight(true);

    /*
      Allow time for React rendering,
      images, fonts, responsive layouts,
      and iframe navigation to settle.
    */

    [
      50,
      100,
      250,
      500,
      750,
      1000,
      1500,
      2500,
      4000,
      6000,
    ].forEach((delay) => {
      const timeoutId = window.setTimeout(() => {
        timeoutIds.delete(timeoutId);

        sendHeight(true);
      }, delay);

      timeoutIds.add(timeoutId);
    });
  };

  /* =========================================
     RESIZE OBSERVER
  ========================================= */

  /*
    Automatically detect changes to:

    TOURNAMENT LANDING PAGE:
    - Hero banner
    - Registration section
    - Division cards
    - Nation jersey cards
    - Schedule and format
    - FAQ expansion and collapse
    - Footer

    WAIVER PAGE:
    - Legal text wrapping
    - Responsive form sizing
    - Validation error messages
    - Signature form changes
    - Successful waiver submission
    - Registration button
  */

  const resizeObserver = new ResizeObserver(() => {
    sendHeight();
  });

  resizeObserver.observe(content);

  /* =========================================
     MUTATION OBSERVER
  ========================================= */

  /*
    Detect React content changes,
    conditional rendering, accordion
    states, and form status changes.

    Only measure layout dimensions.
    Do not inspect or transmit form values.
  */

  const mutationObserver = new MutationObserver(() => {
    sendHeight();
  });

  mutationObserver.observe(content, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,

    attributeFilter: [
      "class",
      "style",
      "src",
      "hidden",
      "open",
      "aria-expanded",
      "aria-invalid",
      "disabled",
      "inert",
    ],
  });

  /* =========================================
     RESPONSIVE VIEWPORT CHANGES
  ========================================= */

  const handleResize = () => {
    const currentWidth =
      document.documentElement.clientWidth;

    /*
      Restart the full measurement
      sequence only when the viewport
      width changes.

      Wix changing the iframe height
      also triggers a resize event.

      Avoid continuous resize loops.
    */

    if (currentWidth !== lastViewportWidth) {
      lastViewportWidth = currentWidth;

      scheduleMeasurements();
    } else {
      sendHeight();
    }
  };

  const handleOrientationChange = () => {
    lastViewportWidth =
      document.documentElement.clientWidth;

    scheduleMeasurements();
  };

  window.addEventListener(
    "resize",
    handleResize
  );

  window.addEventListener(
    "orientationchange",
    handleOrientationChange
  );

  /* =========================================
     IMAGE AND MEDIA LOADING
  ========================================= */

  /*
    Recalculate after images load,
    including lazy-loaded jersey images,
    tournament logos, and future coach
    headshots.
  */

  const handleMediaLoad = (event) => {
    if (
      event.target instanceof HTMLImageElement ||
      event.target instanceof HTMLVideoElement ||
      event.target instanceof HTMLSourceElement
    ) {
      sendHeight();
    }
  };

  const mediaEvents = [
    "load",
    "error",
    "loadedmetadata",
    "loadeddata",
  ];

  mediaEvents.forEach((eventName) => {
    content.addEventListener(
      eventName,
      handleMediaLoad,
      true
    );
  });

  /* =========================================
     FAQ AND TRANSITION ANIMATIONS
  ========================================= */

  /*
    The tournament FAQ uses animated
    grid rows to expand and collapse.

    Measure again when animations and
    transitions finish.
  */

  const handleAnimationEnd = () => {
    sendHeight();
  };

  content.addEventListener(
    "animationend",
    handleAnimationEnd
  );

  content.addEventListener(
    "transitionend",
    handleAnimationEnd
  );

  /* =========================================
     FONT LOADING
  ========================================= */

  /*
    Barlow Condensed and DM Sans are
    loaded externally.

    Recalculate after the fonts load
    because text wrapping may change.
  */

  const handleFontsLoaded = () => {
    sendHeight(true);
  };

  if (document.fonts) {
    document.fonts.ready
      .then(handleFontsLoaded)
      .catch(() => {});

    document.fonts.addEventListener(
      "loadingdone",
      handleFontsLoaded
    );
  }

  /* =========================================
     PAGE LOADING AND NAVIGATION
  ========================================= */

  const handleWindowLoad = () => {
    scheduleMeasurements();
  };

  /*
    Remeasure when navigating back
    from the waiver page to the main
    tournament landing page.

    Also handles pages restored from
    the browser's back-forward cache.
  */

  const handlePageShow = () => {
    lastViewportWidth =
      document.documentElement.clientWidth;

    scheduleMeasurements();
  };

  window.addEventListener(
    "load",
    handleWindowLoad
  );

  window.addEventListener(
    "pageshow",
    handlePageShow
  );

  /* =========================================
     INITIAL MEASUREMENTS
  ========================================= */

  scheduleMeasurements();

  /* =========================================
     CLEANUP
  ========================================= */

  return () => {
    disposed = true;

    resizeObserver.disconnect();
    mutationObserver.disconnect();

    clearMeasurements();

    window.removeEventListener(
      "resize",
      handleResize
    );

    window.removeEventListener(
      "orientationchange",
      handleOrientationChange
    );

    window.removeEventListener(
      "load",
      handleWindowLoad
    );

    window.removeEventListener(
      "pageshow",
      handlePageShow
    );

    mediaEvents.forEach((eventName) => {
      content.removeEventListener(
        eventName,
        handleMediaLoad,
        true
      );
    });

    content.removeEventListener(
      "animationend",
      handleAnimationEnd
    );

    content.removeEventListener(
      "transitionend",
      handleAnimationEnd
    );

    if (document.fonts) {
      document.fonts.removeEventListener(
        "loadingdone",
        handleFontsLoaded
      );
    }

    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame);
    }
  };
}

/* =========================================
   IN-PAGE LINKS INSIDE WIX
========================================= */

const SCROLL_MESSAGE_TYPE = "VITE_SCROLL_TO";

/*
  Inside Wix the iframe is as tall as its
  content, so it never scrolls itself. The
  Wix page has to scroll, and browsers
  don't pass that on for "#" links.

  Use as the onClick of a "#" link. It tells
  the Wix custom element how far down the
  iframe the target is, so it can scroll
  there. The link's normal jump still runs,
  which is all the standalone page needs.
*/
export function scrollWixToLink(event) {
  if (window.parent === window) {
    return;
  }

  const target = document.querySelector(
    event.currentTarget.hash
  );

  if (!target) {
    return;
  }

  window.parent.postMessage(
    {
      type: SCROLL_MESSAGE_TYPE,
      top: Math.round(
        target.getBoundingClientRect().top +
          window.scrollY
      ),
      pathname: window.location.pathname,
    },
    "*"
  );
}
