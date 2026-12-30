// These tests use a fake NIS, so they do not need a running apcupsd.
var net = require('net');
var assert = require('assert');
var ApcAccess = require('../lib/apcaccess');

function record(text) {
  var buffer = Buffer.alloc(text.length + 2);
  buffer.writeUInt16BE(text.length, 0);
  buffer.write(text, 2);
  return buffer;
}

var response = Buffer.concat([
  record('STATUS   : ONLINE \n'),
  record('LINEV    : 232.0 Volts\n'),
  Buffer.alloc(2)
]);

describe('connection', function() {
  var server, sockets, client, onRequest;

  beforeEach(function(done) {
    sockets = [];
    client = new ApcAccess();
    server = net.createServer(function(socket) {
      sockets.push(socket);
      socket.setNoDelay(true);
      socket.on('error', function() {});
      socket.on('data', function() { onRequest(socket); });
    });
    server.listen(0, '127.0.0.1', done);
  });

  afterEach(function(done) {
    client.removeAllListeners();
    client._socket.destroy();
    sockets.forEach(function(socket) { socket.destroy(); });
    server.close(function() { done(); });
  });

  function connect() {
    return client.connect('127.0.0.1', server.address().port);
  }

  function assertStatus(status) {
    assert.deepStrictEqual(Object.assign({}, status), { STATUS: 'ONLINE ', LINEV: '232.0 Volts' });
  }

  // Breaks the first request, then checks that the client works on a new connection.
  function recoversFrom(breakConnection) {
    onRequest = breakConnection;
    return connect().then(function() {
      var disconnected = new Promise(function(fulfill) { client.once('disconnect', fulfill); });
      client.getStatusJson();
      return disconnected;
    }).then(function() {
      onRequest = function(socket) { socket.write(response); };
      return connect();
    }).then(function() {
      return client.getStatusJson();
    }).then(assertStatus);
  }

  it('should read a response split at any position', function() {
    this.timeout(10000);
    var position = 0;
    onRequest = function(socket) {
      var at = position;
      socket.write(response.slice(0, at));
      setTimeout(function() { socket.write(response.slice(at)); }, 5);
    };
    function next() {
      position++;
      if(position >= response.length) return;
      return client.getStatusJson().then(assertStatus).then(next);
    }
    return connect().then(next);
  });

  it('should answer again after a connection closed halfway through a response', function() {
    return recoversFrom(function(socket) { socket.end(response.slice(0, 10)); });
  });

  it('should answer again after a connection closed without a response', function() {
    return recoversFrom(function(socket) { socket.end(); });
  });

  it('should survive a connection error', function() {
    return recoversFrom(function() {
      client._socket.destroy(new Error('read ECONNRESET'));
    });
  });
});
