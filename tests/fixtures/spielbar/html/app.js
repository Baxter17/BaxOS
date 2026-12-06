var besuche = 0
function go(name) {
  document.querySelectorAll('.screen').forEach(function (s) { s.classList.toggle('active', s.id === 'screen-' + name) })
  if (name === 'ende') document.getElementById('zaehler').textContent = String(++besuche)
}
document.getElementById('zu-ende').addEventListener('click', function () { go('ende') })
