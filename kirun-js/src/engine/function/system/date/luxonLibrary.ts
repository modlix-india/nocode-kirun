// luxon, behind a module of our own. luxon.ts loads this file with a dynamic
// import, so every bundler makes it a separate file that is fetched when a date
// function first runs. (Parcel turns a dynamic import of the package itself into
// a plain import at the top of the bundle, which would load luxon for everyone.)
export * from 'luxon';
