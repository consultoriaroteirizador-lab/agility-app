/**
 * @jest-environment node
 *
 * Polyfill do web:smoke. O FormData falso imita o navegador: com 3 argumentos o 2º precisa ser Blob
 * ("parameter 2 is not of type 'Blob'"); campo de texto vai com 2.
 */
class FakeFormData {
  constructor() {
    this.calls = [];
  }

  append(name, value, filename) {
    if (arguments.length >= 3 && !(value instanceof Blob)) {
      throw new TypeError("Failed to execute 'append' on 'FormData': parameter 2 is not of type 'Blob'.");
    }
    this.calls.push(Array.prototype.slice.call(arguments));
  }
}

class FakeXHR {
  open() {}
  overrideMimeType() {}
  send() {
    this.responseText = 'abc';
  }
}

describe('web-smoke formdata-polyfill', () => {
  const originalFormData = global.FormData;
  const originalXHR = global.XMLHttpRequest;

  beforeEach(() => {
    global.FormData = FakeFormData;
    global.XMLHttpRequest = FakeXHR;
    jest.isolateModules(() => {
      require('../formdata-polyfill');
    });
  });

  afterEach(() => {
    global.FormData = originalFormData;
    global.XMLHttpRequest = originalXHR;
  });

  it('campo de texto junto com foto: vai com 2 argumentos, sem o erro de Blob', () => {
    const fd = new FormData();
    expect(() => fd.append('odometer', '200300')).not.toThrow();
    expect(fd.calls[0]).toEqual(['odometer', '200300']);
  });

  it('arquivo no formato do React Native ({ uri, name, type }) vira Blob com o nome', () => {
    const fd = new FormData();
    fd.append('photo', { uri: 'blob:http://localhost/1', name: 'nota.jpg', type: 'image/jpeg' });
    const [name, value, filename] = fd.calls[0];
    expect(name).toBe('photo');
    expect(value).toBeInstanceOf(Blob);
    expect(value.type).toBe('image/jpeg');
    expect(filename).toBe('nota.jpg');
  });

  it('Blob com nome passa como veio', () => {
    const fd = new FormData();
    const blob = new Blob(['x']);
    fd.append('file', blob, 'x.bin');
    expect(fd.calls[0]).toEqual(['file', blob, 'x.bin']);
  });
});
