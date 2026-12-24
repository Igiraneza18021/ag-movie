
const response = await fetch("https://www.oshakurfilms.com/seasons");
const html = await response.text();

const links = [
  ...html.matchAll(/href=["']([^"']+)["']/gi)
].map(match => match[1]);

const watchLinks = [
  ...new Set(links.filter(link => link.includes("/watch/")))
];

console.log("HTTP:", response.status);
console.log("Total unique watch links:", watchLinks.length);

watchLinks.forEach(link => console.log(link));
