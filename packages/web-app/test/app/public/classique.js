importScripts('/outil.js'); onmessage = async (e) => postMessage({ somme: ajoute(e.data, 10), cases: (await (await fetch('/donnees/carte.json')).json()).cases });
