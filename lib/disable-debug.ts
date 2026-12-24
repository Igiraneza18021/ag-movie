// Production console filtering. JavaScript debugger statements cannot be
// reliably disabled by replacing window properties or the Function constructor.
if (typeof window !== "undefined" && process.env.NODE_ENV === "production") {
  console.log = () => {}
  console.warn = () => {}
  console.debug = () => {}
  console.info = () => {}
}
